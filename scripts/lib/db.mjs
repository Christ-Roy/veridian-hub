/**
 * Helper Postgres partagé pour les scripts opérationnels (init-stripe,
 * sync-billing, seed-dev-user, ...).
 *
 * Post-migration Auth.js / Prisma : on tape directement la base via `pg`
 * plutôt que de remonter Prisma hors Next (lourd à setup hors runtime Next).
 *
 * Tables ciblées (toutes dans le schema `hub_app`) :
 *   - hub_app.products
 *   - hub_app.prices
 *   - hub_app.users / hub_app.accounts (pour seed)
 *   - hub_app.tenants (lecture verif)
 */

import pg from 'pg';

const { Client } = pg;

export function createPgClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required');
  }
  // Délais bornés (11/12) : sans eux, un port qui accepte la connexion sans répondre (base en cours de
  // redémarrage derrière le pgproxy) figeait le démarrage du conteneur, init-stripe avant server.js.
  return new Client({
    connectionString,
    connectionTimeoutMillis: Number(process.env.PG_CONNECT_TIMEOUT_MS) || 10_000,
    query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS) || 60_000,
  });
}

/**
 * Exécute une fonction avec un client Postgres ouvert. Le client est
 * automatiquement fermé en sortie, succès ou erreur.
 */
export async function withPg(fn) {
  const client = createPgClient();
  await client.connect();
  try {
    return await fn(client);
  } finally {
    try { await client.end(); } catch { /* ignore */ }
  }
}
