// @vitest-environment node
/**
 * Le démarrage du conteneur enchaîne `prisma migrate deploy && node scripts/init-stripe.mjs && node server.js`.
 * Le 11/12, pendant le redémarrage de la base staging, init-stripe est resté figé 10 minutes sur une
 * connexion acceptée sans réponse : server.js n'a jamais démarré. Le script doit rendre la main, en 0.
 */
import { spawn } from 'child_process';
import { createServer, type Server, type Socket } from 'net';
import { join } from 'path';
import { afterEach, describe, expect, it } from 'vitest';

const SCRIPT = join(__dirname, '../../scripts/init-stripe.mjs');
let serveur: Server | undefined;
const prises: Socket[] = [];

/** Un port qui accepte la connexion et ne répond jamais (comme un pgproxy devant une base qui démarre). */
async function portMuet(): Promise<number> {
  serveur = createServer((s) => { prises.push(s); });
  await new Promise<void>((ok) => serveur!.listen(0, '127.0.0.1', ok));
  return (serveur.address() as { port: number }).port;
}

function lancer(env: Record<string, string>): Promise<{ code: number | null; ms: number; sortie: string }> {
  const debut = Date.now();
  return new Promise((ok) => {
    const p = spawn(process.execPath, [SCRIPT], { env: { PATH: process.env.PATH ?? '', ...env } });
    let sortie = '';
    p.stdout.on('data', (d) => { sortie += d; });
    p.stderr.on('data', (d) => { sortie += d; });
    p.on('exit', (code) => ok({ code, ms: Date.now() - debut, sortie }));
  });
}

afterEach(() => {
  prises.splice(0).forEach((s) => s.destroy());
  serveur?.close();
});

describe('init-stripe ne retient jamais le démarrage', () => {
  it('base muette : la connexion abandonne au bout de PG_CONNECT_TIMEOUT_MS et sort en 0', async () => {
    const port = await portMuet();
    const r = await lancer({
      DATABASE_URL: `postgresql://u:p@127.0.0.1:${port}/hub`,
      STRIPE_SECRET_KEY: 'sk_test_epreuve',
      PG_CONNECT_TIMEOUT_MS: '1500',
      STRIPE_INIT_PLAFOND_MS: '600000',
    });
    expect(r.code).toBe(0);
    expect(r.ms).toBeLessThan(10_000);
    expect(r.sortie).toMatch(/Erreur init Stripe/);
  }, 20_000);

  it('plafond global : sort en 0 même si une étape reste pendue', async () => {
    const port = await portMuet();
    const r = await lancer({
      DATABASE_URL: `postgresql://u:p@127.0.0.1:${port}/hub`,
      STRIPE_SECRET_KEY: 'sk_test_epreuve',
      PG_CONNECT_TIMEOUT_MS: '600000',
      STRIPE_INIT_PLAFOND_MS: '1500',
    });
    expect(r.code).toBe(0);
    expect(r.ms).toBeLessThan(10_000);
    expect(r.sortie).toMatch(/plafond de 1500 ms dépassé/);
  }, 20_000);
});
