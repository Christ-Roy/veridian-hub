/**
 * Migration des secrets chiffrés vers le coffre clients (VER-284). NON LANCÉ : Robert et ops le lancent.
 * Registre : un fichier par table dans scripts/coffre-migrer/. Pour chaque table : lecture, déchiffrement de l'ancienne
 * colonne, écriture au Worker, RELECTURE, vidage seulement si identique. Idempotent.
 *
 *   node --import tsx scripts/coffre-migrer.ts --dry-run               # lit et déchiffre, n'écrit rien
 *   node --import tsx scripts/coffre-migrer.ts --table=evenement_abonnement
 *
 * Prérequis (hors dry-run) : COFFRE_WORKER_URL, MCP_SIGNING_JWK (le Hub signe son jeton `hub`), VAULT_ENC_KEY (le déchiffrement legacy).
 * Sorties : 0 = tout vérifié ; 1 = des échecs (comptés, jamais de valeur) ; 2 = non abouti.
 */
import { migrerTable, type RapportTable } from './coffre-migrer/moteur';
import { evenementAbonnement } from './coffre-migrer/evenement_abonnement';
import { iaBranchements } from './coffre-migrer/ia_branchements';
import { tenantIdp } from './coffre-migrer/tenant_idp';
import { fournisseurConnexions } from './coffre-migrer/fournisseur_connexions';
import { connexionExterne } from './coffre-migrer/connexion_externe';
import { connecteurClients } from './coffre-migrer/connecteur_clients';
import { secretsHubParDefaut, type SecretsHub } from '@/lib/coffre/secrets';

/** Une entrée par table : son nom et la façon de la migrer. Chaque table garde son type de ligne. */
const REGISTRE: Array<{ table: string; migrer: (s: SecretsHub, o: { dryRun: boolean }) => Promise<RapportTable> }> = [
  { table: evenementAbonnement.table, migrer: (s, o) => migrerTable(evenementAbonnement, s, o) },
  { table: iaBranchements.table, migrer: (s, o) => migrerTable(iaBranchements, s, o) },
  { table: tenantIdp.table, migrer: (s, o) => migrerTable(tenantIdp, s, o) },
  { table: fournisseurConnexions.table, migrer: (s, o) => migrerTable(fournisseurConnexions, s, o) },
  { table: connexionExterne.table, migrer: (s, o) => migrerTable(connexionExterne, s, o) },
  { table: connecteurClients.table, migrer: (s, o) => migrerTable(connecteurClients, s, o) },
];

async function principal(argv: string[]): Promise<number> {
  const dryRun = argv.includes('--dry-run');
  const choix = argv.find((a) => a.startsWith('--table='))?.slice('--table='.length);
  const tables = choix ? REGISTRE.filter((t) => t.table === choix) : REGISTRE;
  if (tables.length === 0) {
    console.error(JSON.stringify({ etat: 'non_abouti', raison: 'table_inconnue' }));
    return 2;
  }
  if (!process.env.VAULT_ENC_KEY) {
    console.error(JSON.stringify({ etat: 'non_abouti', raison: 'VAULT_ENC_KEY_absente' }));
    return 2;
  }
  if (!dryRun && (!process.env.COFFRE_WORKER_URL || !process.env.MCP_SIGNING_JWK)) {
    console.error(JSON.stringify({ etat: 'non_abouti', raison: 'COFFRE_WORKER_URL_ou_MCP_SIGNING_JWK_absente' }));
    return 2;
  }
  let code = 0;
  for (const t of tables) {
    const r = await t.migrer(secretsHubParDefaut(), { dryRun });
    // Comptes seulement : aucune valeur, aucun nom de secret.
    console.log(
      JSON.stringify({
        etat: r.echecs.length ? 'avec_echecs' : 'fait',
        table: r.table,
        dryRun,
        lues: r.lues,
        ecrites: r.ecrites,
        verifiees: r.verifiees,
        videes: r.videes,
        echecs: r.echecs.length,
      }),
    );
    if (r.echecs.length > 0) code = 1;
  }
  return code;
}

// Une erreur imprévue (base injoignable, Worker absent…) n'est pas « des échecs comptés » : c'est NON ABOUTI (2), et le message
// ne porte que le nom de l'erreur et son code, jamais une valeur ni une URL avec mot de passe.
principal(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: unknown) => {
    const e = err as { name?: string; code?: string };
    console.error(JSON.stringify({ etat: 'non_abouti', raison: 'erreur', erreur: e?.name ?? 'inconnue', code: e?.code ?? null }));
    process.exit(2);
  },
);
