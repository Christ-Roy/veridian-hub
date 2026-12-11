// @vitest-environment node
// Migration de l'ancien coffre vers le Worker (VER-284) : idempotente, vérifiée par relecture, sans effacement sans preuve.
import { beforeEach, describe, expect, it } from 'vitest';

import { ouvrir, sceller } from '@/lib/coffre/chiffre';
import { clientCoffreCloudflare } from '@/lib/coffre/magasin-cloudflare';
import { migrerCoffreLegacy, type LigneLegacy } from '@/lib/coffre/migration';
import { gerer } from '@/workers/coffre-clients/src/gerer';

import { jeton, nouvelleCle, monde, ORG, ORG2, type Cle, type Monde } from '../../coffre-clients/harnais';

let cle: Cle;
let m: Monde;
const ENV = { VAULT_ENC_KEY: 'k'.repeat(43) } as NodeJS.ProcessEnv;
const URL_WORKER = 'https://coffre.test';

beforeEach(async () => {
  cle = await nouvelleCle();
  m = monde(cle);
});

/** Ancien coffre : la valeur est scellée par le Hub (v2, VAULT_ENC_KEY), comme avant la séparation. */
function legacy(id: string, tenantId: string, nom: string, valeur: string, genre = 'cle-ia', app: string | null = 'twenty'): LigneLegacy {
  // Le scellé legacy est celui de lib/coffre/chiffre (v2, contexte par genre) : on le produit exactement comme le Hub le faisait.
  const scelle = sceller(valeur, `veridian-hub/coffre/${genre}/v2`, 'v2', ENV);
  return { id, tenantId, nom, genre, app, scelle };
}

const clients = () => clientCoffreCloudflare(URL_WORKER, (u, i) => gerer(new Request(u, i), m.env, m.deps));
const dechiffrerLegacy = (l: LigneLegacy) => ouvrir(l.scelle, `veridian-hub/coffre/${l.genre}/v2`, 'v2', ENV);

describe('migration du coffre legacy', () => {
  it('migre, vérifie par relecture, efface seulement après preuve ; une seconde passe ne change rien', async () => {
    const lignes = [legacy('a1', ORG, 'Mistral du CRM', 'valeur-mistral-123456'), legacy('a2', ORG, 'Jeton Gmail', 'valeur-gmail-987654', 'jeton-fournisseur', null)];
    const effaces: string[] = [];
    const deps = {
      clients: clients(),
      dechiffrer: dechiffrerLegacy,
      jetonEcriture: async () => jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'], sujet: 'service', sub: 'migration' }),
      jetonLecture: async () => jeton(cle, { scope: ['coffre:lecture'], sujet: 'service', sub: 'migration' }),
      effacer: async (id: string) => {
        effaces.push(id);
      },
    };
    const r1 = await migrerCoffreLegacy({ ...deps, lignes });
    expect(r1).toEqual({ migrees: 2, deja: 0, echecs: [] });
    expect(effaces).toEqual(['a1', 'a2']);
    // Les valeurs sont au Worker, chiffrées par lui.
    const ligne = m.sql.prepare("SELECT scelle FROM secrets WHERE nom = 'Mistral du CRM'").get() as { scelle: string };
    expect(ligne.scelle.startsWith('v3.')).toBe(true);
    // Seconde passe (la suppression d'origine a pu échouer après l'écriture) : rien en double, effacement idempotent.
    const r2 = await migrerCoffreLegacy({ ...deps, lignes });
    expect(r2).toEqual({ migrees: 0, deja: 2, echecs: [] });
    expect((m.sql.prepare('SELECT COUNT(*) AS n FROM secrets').get() as { n: number }).n).toBe(2);
  });

  it('un scellé illisible ne passe pas : rien n\'est écrit, rien n\'est effacé', async () => {
    const bon = legacy('ok', ORG, 'Bon', 'valeur-bonne-123456');
    const casse = { ...legacy('ko', ORG, 'Casse', 'valeur-casse-123456'), scelle: 'v2.AAAA.BBBB.CCCC' };
    const effaces: string[] = [];
    const r = await migrerCoffreLegacy({
      lignes: [casse, bon],
      clients: clients(),
      dechiffrer: dechiffrerLegacy,
      jetonEcriture: async () => jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'], sujet: 'service' }),
      jetonLecture: async () => jeton(cle, { scope: ['coffre:lecture'], sujet: 'service' }),
      effacer: async (id) => {
        effaces.push(id);
      },
    });
    expect(r.echecs).toEqual([{ id: 'ko', raison: 'dechiffrement' }]);
    expect(r.migrees).toBe(1);
    expect(effaces).toEqual(['ok']);
  });

  it('une relecture divergente n\'efface rien : un secret différent au Worker est signalé', async () => {
    const ligne = legacy('d1', ORG, 'Divergent', 'valeur-originale-123');
    // Le Worker porte déjà un secret de même nom, avec une autre valeur.
    const admin = await jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'], sujet: 'service' });
    await clients().poser(admin, { nom: 'Divergent', genre: 'cle-ia', app: 'twenty', valeur: 'valeur-differente-999' });
    const effaces: string[] = [];
    const r = await migrerCoffreLegacy({
      lignes: [ligne],
      clients: clients(),
      dechiffrer: dechiffrerLegacy,
      jetonEcriture: async () => admin,
      jetonLecture: async () => jeton(cle, { scope: ['coffre:lecture'], sujet: 'service' }),
      effacer: async (id) => {
        effaces.push(id);
      },
    });
    expect(r.echecs).toEqual([{ id: 'd1', raison: 'divergent' }]);
    expect(effaces).toEqual([]);
  });

  it('une relecture qui ne renvoie pas la même valeur (Worker sabotée) n\'efface rien', async () => {
    const ligne = legacy('s1', ORG2, 'Sabote', 'valeur-saine-123456');
    const c = clients();
    const sabote = { ...c, valeur: async (j: string, n: string) => ({ ...(await c.valeur(j, n))!, valeur: 'autre-chose-du-tout' }) };
    const effaces: string[] = [];
    const r = await migrerCoffreLegacy({
      lignes: [ligne],
      clients: sabote,
      dechiffrer: dechiffrerLegacy,
      jetonEcriture: async () => jeton(cle, { org: ORG2, scope: ['coffre:ecriture', 'coffre:lecture'], sujet: 'service' }),
      jetonLecture: async () => jeton(cle, { org: ORG2, scope: ['coffre:lecture'], sujet: 'service' }),
      effacer: async (id) => {
        effaces.push(id);
      },
    });
    expect(r.echecs).toEqual([{ id: 's1', raison: 'relecture' }]);
    expect(effaces).toEqual([]);
  });
});
