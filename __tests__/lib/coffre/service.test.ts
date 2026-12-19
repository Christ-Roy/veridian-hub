// @vitest-environment node
// Le Hub (droits, jetons, service) contre le VRAI Worker coffre-clients, en processus (VER-284). Mêmes gardes que la prod :
// rôle, espace vivant, périmètre d'app, audit, valeur jamais en liste, révocation.
import { exportJWK, decodeJwt, jwtVerify, createLocalJWKSet } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { clientCoffreCloudflare } from '@/lib/coffre/magasin-cloudflare';
import { jetonServiceParEchange, type ComptesService, type EchangeurRfc8693, type PortsJeton } from '@/lib/coffre/jeton-coffre';
import { lister, poser, tourner, supprimer, auditer, jetonPourApp, ErreurCoffre, type Ports } from '@/lib/coffre/service';
import { ErreurJeton } from '@/lib/coffre/jeton-coffre';
import type { RoleCoffre } from '@/lib/coffre/magasin';
import { gerer } from '@/workers/coffre-clients/src/gerer';
import { ouvrirScelle } from '@/workers/coffre-clients/src/chiffre';

import { ISS, MAITRE, ORG, ORG2, monde, nouvelleCle, type Cle, type Monde } from '../../coffre-clients/harnais';

const URL_WORKER = 'https://coffre.test';
const VALEUR = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123';
const PROPRIO = 'hub-proprio';
const MEMBRE = 'hub-membre';
const ADMIN = 'hub-admin';
const ANCIEN_ENV = { ...process.env };

let cle: Cle;
let m: Monde;
let roles: Record<string, RoleCoffre>;
let vivants: Set<string>;
let comptes: Record<string, string[]>;

function ports(): Ports {
  const espaces = {
    async tenantVivant(t: string) {
      return vivants.has(t);
    },
    async role(t: string, u: string) {
      return t === ORG ? (roles[u] ?? null) : null;
    },
  };
  const compteService: ComptesService = {
    async portees(t, c) {
      return t === ORG && comptes[c] ? (comptes[c] as never) : null;
    },
  };
  const jetons: PortsJeton = { espaces, comptes: compteService };
  // Le Worker est appelé en processus : même code, mêmes garde-fous, sans réseau.
  const fetchWorker = (u: string, i?: RequestInit) => gerer(new Request(u, i), m.env, m.deps);
  return { clients: clientCoffreCloudflare(URL_WORKER, fetchWorker), jetons };
}

beforeAll(async () => {
  cle = await nouvelleCle();
  process.env.MCP_SIGNING_JWK = JSON.stringify({ ...(await exportJWK(cle.privee)), kid: cle.kid, alg: 'ES256', use: 'sig' });
  process.env.AUTH_URL = ISS;
});
afterAll(() => {
  process.env = ANCIEN_ENV;
});
beforeEach(() => {
  m = monde(cle);
  roles = { [PROPRIO]: 'owner', [ADMIN]: 'admin', [MEMBRE]: 'member' };
  vivants = new Set([ORG, ORG2]);
  comptes = { 'compte-test': ['coffre:lecture', 'coffre:ecriture'] };
});

const erreurDe = async (p: Promise<unknown>): Promise<{ raison: string; statut: number }> => {
  try {
    await p;
  } catch (e) {
    // Les refus de droits viennent du module de jetons (ErreurJeton) ou du service (ErreurCoffre) : même forme.
    if (e instanceof ErreurCoffre || e instanceof ErreurJeton) return { raison: e.raison, statut: e.statut };
    throw e;
  }
  throw new Error('aucune erreur levée');
};

describe('Hub : droits et valeur jamais en liste', () => {
  it('le propriétaire pose ; la réponse et la liste ne portent ni valeur ni scellé ; le Worker chiffre', async () => {
    const p = ports();
    const pose = await poser(p, { tenantId: ORG, hubUserId: PROPRIO, nom: 'Mistral du CRM', genre: 'cle-ia', app: 'twenty', valeur: VALEUR });
    expect(JSON.stringify(pose)).not.toContain(VALEUR);
    const liste = await lister(p, ORG, PROPRIO);
    expect(liste).toHaveLength(1);
    expect(JSON.stringify(liste)).not.toContain(VALEUR);
    expect(JSON.stringify(liste)).not.toContain('scelle');
    const ligne = m.sql.prepare('SELECT scelle FROM secrets').get() as { scelle: string };
    expect(ligne.scelle).not.toContain(VALEUR);
    expect(await ouvrirScelle(ligne.scelle, ORG, 'Mistral du CRM', MAITRE)).toBe(VALEUR);
  });

  it('un membre lit la liste mais n\'écrit pas : refus au jeton, rien en base', async () => {
    const p = ports();
    await poser(p, { tenantId: ORG, hubUserId: PROPRIO, nom: 'Mistral du CRM', genre: 'cle-ia', app: 'twenty', valeur: VALEUR });
    expect(await lister(p, ORG, MEMBRE)).toHaveLength(1);
    expect(await erreurDe(poser(p, { tenantId: ORG, hubUserId: MEMBRE, nom: 'Autre', genre: 'autre', valeur: VALEUR }))).toEqual({ raison: 'role_insuffisant', statut: 403 });
    const id = (m.sql.prepare('SELECT id FROM secrets').get() as { id: string }).id;
    expect(await erreurDe(tourner(p, { tenantId: ORG, hubUserId: MEMBRE, id, valeur: 'nouvelle-valeur-9876' }))).toEqual({ raison: 'role_insuffisant', statut: 403 });
    expect(await erreurDe(supprimer(p, { tenantId: ORG, hubUserId: MEMBRE, id }))).toEqual({ raison: 'role_insuffisant', statut: 403 });
    expect((m.sql.prepare('SELECT COUNT(*) AS n FROM secrets').get() as { n: number }).n).toBe(1);
  });

  it('CASA 3.1.4 (IDOR) : l\'identifiant d\'un secret d\'une organisation, présenté avec une AUTRE organisation, ne change rien', async () => {
    const p = ports();
    await poser(p, { tenantId: ORG, hubUserId: PROPRIO, nom: 'Clé ORG', genre: 'autre', valeur: VALEUR });
    const id = (m.sql.prepare('SELECT id FROM secrets').get() as { id: string }).id;
    // Le propriétaire d'ORG a bien le droit sur ORG2 ? Non : il n'a aucun rôle là-bas. L'id d'ORG ne sert donc à rien ailleurs.
    expect((await erreurDe(tourner(p, { tenantId: ORG2, hubUserId: PROPRIO, id, valeur: 'valeur-piratee-9876' }))).statut).toBeGreaterThanOrEqual(400);
    expect((await erreurDe(supprimer(p, { tenantId: ORG2, hubUserId: PROPRIO, id }))).statut).toBeGreaterThanOrEqual(400);
    expect((m.sql.prepare('SELECT COUNT(*) AS n FROM secrets').get() as { n: number }).n).toBe(1);
  });

  it('un admin écrit, un non-membre ne voit rien (espace introuvable)', async () => {
    const p = ports();
    await poser(p, { tenantId: ORG, hubUserId: ADMIN, nom: 'Clé admin', genre: 'autre', valeur: VALEUR });
    expect(await erreurDe(lister(p, ORG, 'inconnu'))).toEqual({ raison: 'espace_introuvable', statut: 404 });
  });

  it('valeur refusée à la validation du Hub, rien n\'est envoyé au Worker', async () => {
    const p = ports();
    expect(await erreurDe(poser(p, { tenantId: ORG, hubUserId: PROPRIO, nom: 'Ok', genre: 'autre', valeur: 'avec espace' }))).toEqual({ raison: 'valeur_invalide', statut: 400 });
    expect((m.sql.prepare('SELECT COUNT(*) AS n FROM secrets').get() as { n: number }).n).toBe(0);
  });
});

describe('Hub : périmètre d\'organisation et d\'app', () => {
  it('une app ne lit que ses secrets, dans l\'espace vivant, en lisant DIRECTEMENT au Worker', async () => {
    const p = ports();
    await poser(p, { tenantId: ORG, hubUserId: PROPRIO, nom: 'Jeton CRM', genre: 'jeton-fournisseur', app: 'twenty', valeur: VALEUR });
    await poser(p, { tenantId: ORG, hubUserId: PROPRIO, nom: 'Clé Notifuse', genre: 'cle-api-app', app: 'notifuse', valeur: 'valeur-notifuse-99887' });
    const crm = await jetonPourApp(p, { tenantId: ORG, app: 'twenty' });
    const client = clientCoffreCloudflare(URL_WORKER, (u, i) => gerer(new Request(u, i), m.env, m.deps));
    expect((await client.valeur(crm.jeton, 'Jeton CRM'))?.valeur).toBe(VALEUR);
    expect(await erreurDe(client.valeur(crm.jeton, 'Clé Notifuse'))).toEqual({ raison: 'app_refusee', statut: 403 });
  });

  it('un espace suspendu ne livre plus de jeton d\'app ni d\'écran', async () => {
    const p = ports();
    vivants.delete(ORG);
    expect(await erreurDe(jetonPourApp(p, { tenantId: ORG, app: 'twenty' }))).toEqual({ raison: 'espace_introuvable', statut: 404 });
    expect(await erreurDe(lister(p, ORG, PROPRIO))).toEqual({ raison: 'espace_introuvable', statut: 404 });
  });

  it('une app inconnue n\'obtient aucun jeton', async () => {
    expect(await erreurDe(jetonPourApp(ports(), { tenantId: ORG, app: 'pirate' }))).toEqual({ raison: 'app_inconnue', statut: 400 });
  });

  it('un retrait de membre coupe le jeton de rôle au prochain jeton émis', async () => {
    const p = ports();
    expect(await lister(p, ORG, MEMBRE)).toEqual([]);
    delete roles[MEMBRE];
    expect(await erreurDe(lister(p, ORG, MEMBRE))).toEqual({ raison: 'espace_introuvable', statut: 404 });
  });
});

describe('Hub : jetons', () => {
  it('le jeton émis est court (5 min), ES256, aud coffre, émis par le Hub, vérifiable avec la clé publique servie', async () => {
    const p = ports();
    const r = await (await import('@/lib/coffre/jeton-coffre')).emettreJetonCoffre(p.jetons, { kind: 'ecran', hubUserId: PROPRIO, tenantId: ORG }, ['coffre:lecture']);
    const c = decodeJwt(r.jeton);
    expect(c.exp! - c.iat!).toBe(300);
    expect(c.aud).toBe('coffre');
    expect(c.iss).toBe(ISS);
    expect(c.veridian_sujet).toBe('personne');
    const verif = await jwtVerify(r.jeton, createLocalJWKSet({ keys: [cle.publique as never] }), { issuer: ISS, audience: 'coffre' });
    expect(verif.payload.veridian_org).toBe(ORG);
  });

  it('une personne ne demande pas une portée qu\'elle n\'a pas : rôle vérifié à l\'émission', async () => {
    expect(await erreurDe(auditer(ports(), { tenantId: ORG, hubUserId: MEMBRE, limite: 10 }))).toEqual({ raison: 'role_insuffisant', statut: 403 });
    expect((await auditer(ports(), { tenantId: ORG, hubUserId: PROPRIO, limite: 10 })).length).toBeGreaterThanOrEqual(0);
  });

  it('un compte de service ne reçoit que les portées qui lui sont accordées', async () => {
    const p = ports();
    const { emettreJetonCoffre } = await import('@/lib/coffre/jeton-coffre');
    const ok = await emettreJetonCoffre(p.jetons, { kind: 'service', compte: 'compte-test', tenantId: ORG }, ['coffre:lecture']);
    expect(ok.portees).toEqual(['coffre:lecture']);
    expect(await erreurDe(emettreJetonCoffre(p.jetons, { kind: 'service', compte: 'compte-test', tenantId: ORG }, ['coffre:gestion']))).toEqual({ raison: 'portee_refusee', statut: 403 });
    expect(await erreurDe(emettreJetonCoffre(p.jetons, { kind: 'service', compte: 'absent', tenantId: ORG }, ['coffre:lecture']))).toEqual({ raison: 'compte_inactif', statut: 403 });
  });

  it('l\'échange RFC 8693 n\'est appelé qu\'après les droits du compte, avec l\'audience coffre', async () => {
    const p = ports();
    const appels: Array<{ audience: string; tenantId: string }> = [];
    const echangeur: EchangeurRfc8693 = {
      async echanger(a) {
        appels.push({ audience: a.audience, tenantId: a.tenantId });
        return 'jeton-echange';
      },
    };
    expect(await jetonServiceParEchange(p.jetons, { jetonSujet: 'mcps_x', tenantId: ORG, compte: 'compte-test', portees: ['coffre:lecture'] }, echangeur)).toBe('jeton-echange');
    expect(appels).toEqual([{ audience: 'coffre', tenantId: ORG }]);
    // Compte refusé : l'échangeur n'est jamais appelé.
    appels.length = 0;
    await expect(jetonServiceParEchange(p.jetons, { jetonSujet: 'mcps_x', tenantId: ORG, compte: 'absent', portees: ['coffre:lecture'] }, echangeur)).rejects.toMatchObject({ raison: 'compte_inactif' });
    expect(appels).toEqual([]);
  });
});

describe('Hub : audit visible par le propriétaire, jamais de valeur', () => {
  it('le journal liste les opérations sans valeur', async () => {
    const p = ports();
    const pose = await poser(p, { tenantId: ORG, hubUserId: PROPRIO, nom: 'Mistral du CRM', genre: 'cle-ia', app: 'twenty', valeur: VALEUR });
    await tourner(p, { tenantId: ORG, hubUserId: PROPRIO, id: pose.id, valeur: 'nouvelle-valeur-98765' });
    const journal = await auditer(p, { tenantId: ORG, hubUserId: PROPRIO, limite: 50 });
    const actions = journal.map((l) => l.action);
    expect(actions).toEqual(expect.arrayContaining(['coffre.pose', 'coffre.rotation', 'coffre.consultation_audit']));
    expect(JSON.stringify(journal)).not.toContain(VALEUR);
    expect(JSON.stringify(journal)).not.toContain('nouvelle-valeur-98765');
  });

  it('la suppression est tracée', async () => {
    const p = ports();
    const pose = await poser(p, { tenantId: ORG, hubUserId: PROPRIO, nom: 'Jetable', genre: 'autre', valeur: VALEUR });
    expect(await supprimer(p, { tenantId: ORG, hubUserId: PROPRIO, id: pose.id })).toBe(true);
    const journal = await auditer(p, { tenantId: ORG, hubUserId: PROPRIO, limite: 50 });
    expect(journal.map((l) => l.action)).toContain('coffre.suppression');
  });
});
