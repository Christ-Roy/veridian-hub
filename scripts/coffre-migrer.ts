/**
 * Migration de l'ancien coffre vers le Worker coffre-clients (VER-284). NON LANCÉ : c'est Robert et ops qui le lancent.
 * Idempotent et vérifié (lib/coffre/migration.ts). Refuse d'agir sans les deux prérequis :
 * - VAULT_ENC_KEY (la clé qui déchiffre l'ancien coffre, le temps de la migration) ;
 * - un jeton de compte de service (VER-283) pour écrire et relire chez le Worker : tant que VER-283 n'est pas fusionné,
 *   le script s'arrête avec le code 2 (non abouti), jamais avec un faux succès.
 *
 * Usage (ops) : COFFRE_WORKER_URL=… node --import tsx scripts/coffre-migrer.ts
 */
import { ouvrir } from '@/lib/coffre/chiffre';
import { migrerCoffreLegacy } from '@/lib/coffre/migration';
import { clientCoffreCloudflare } from '@/lib/coffre/magasin-cloudflare';
import { effacerAncienCoffre, lireAncienCoffre } from '@/lib/coffre/magasin-prisma';
import { prisma } from '@/lib/prisma';

/** Émet un jeton de compte de service pour une organisation. Branché à VER-283 : aucun compte n'existe encore. */
async function jetonDeServiceVer283(_tenantId: string, _portees: string[]): Promise<string> {
  throw new Error('jeton_service_requis (VER-283 non fusionné)');
}

async function principal(): Promise<number> {
  const vault = (process.env.VAULT_ENC_KEY ?? '').trim();
  const url = (process.env.COFFRE_WORKER_URL ?? '').trim();
  if (!vault || !url) {
    console.error(JSON.stringify({ etat: 'non_abouti', raison: !vault ? 'VAULT_ENC_KEY_absente' : 'COFFRE_WORKER_URL_absente' }));
    return 2;
  }
  const lignes = await lireAncienCoffre(prisma);
  try {
    const rapport = await migrerCoffreLegacy({
      lignes,
      dechiffrer: (l) => ouvrir(l.scelle, `veridian-hub/coffre/${l.genre}/v2`, 'v2', { VAULT_ENC_KEY: vault } as unknown as NodeJS.ProcessEnv),
      clients: clientCoffreCloudflare(url),
      jetonEcriture: (t) => jetonDeServiceVer283(t, ['coffre:ecriture', 'coffre:lecture']),
      jetonLecture: (t) => jetonDeServiceVer283(t, ['coffre:lecture']),
      effacer: (id) => effacerAncienCoffre(prisma, id),
    });
    // Comptes seulement : aucune valeur, aucun nom de secret.
    console.log(JSON.stringify({ etat: rapport.echecs.length ? 'avec_echecs' : 'fait', lignes: lignes.length, migrees: rapport.migrees, deja: rapport.deja, echecs: rapport.echecs.length }));
    return rapport.echecs.length ? 1 : 0;
  } catch (e) {
    console.error(JSON.stringify({ etat: 'non_abouti', raison: e instanceof Error ? e.message : 'erreur' }));
    return 2;
  }
}

principal().then((code) => process.exit(code));
