// Harnais des tests du Worker coffre-clients (VER-284) : vraie base SQLite exécutant la migration D1, jetons ES256 signés
// comme le Hub, JWKS servi en processus, alertes captées. Aucun appel réseau.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';

import { reinitialiserCacheJwks, gerer } from '@/workers/coffre-clients/src/gerer';
import type { D1Like, Deps, Env, RequeteD1, Scope } from '@/workers/coffre-clients/src/types';

export const ISS = 'https://app.veridian.site';
export const JWKS_URL = `${ISS}/.well-known/jwks.json`;
export const ALERTE_URL = `${ISS}/api/coffre/alerte`;
export const ORG = '11111111-1111-4111-8111-111111111111';
export const ORG2 = '22222222-2222-4222-8222-222222222222';
export const ALERTE_SECRET = 'secret-alerte-de-test-0123456789abcdef';
/** 32 octets en base64 : la maîtresse de test. */
export const MAITRE = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 7 + 3) & 0xff)).toString('base64');
export const MAITRE_AUTRE = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 11 + 5) & 0xff)).toString('base64');

const MIGRATION = readFileSync(join(__dirname, '../../workers/coffre-clients/migrations/0001_coffre_clients.sql'), 'utf8');

export function base(): { sql: DatabaseSync; db: D1Like } {
  const sql = new DatabaseSync(':memory:');
  sql.exec(MIGRATION);
  return { sql, db: d1Sur(sql) };
}

/** Adaptateur D1 sur SQLite : même forme que l'API D1 (prepare, bind, first, all, run). */
export function d1Sur(sql: DatabaseSync): D1Like {
  return {
    prepare(texte: string): RequeteD1 {
      let args: unknown[] = [];
      const req: RequeteD1 = {
        bind(...v: unknown[]) {
          args = v.map((x) => (x === undefined ? null : x));
          return req;
        },
        async first<T>() {
          const r = sql.prepare(texte).get(...(args as never[]));
          return (r ?? null) as T | null;
        },
        async all<T>() {
          return { results: sql.prepare(texte).all(...(args as never[])) as T[] };
        },
        async run() {
          const r = sql.prepare(texte).run(...(args as never[]));
          return { meta: { changes: Number(r.changes) } };
        },
      };
      return req;
    },
  };
}

export type Cle = { privee: CryptoKey; publique: JWK; kid: string };

export async function nouvelleCle(kid = 'cle-test-1'): Promise<Cle> {
  const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: true });
  const publique = { ...(await exportJWK(publicKey)), kid, alg: 'ES256', use: 'sig' };
  return { privee: privateKey, publique, kid };
}

export type OptionsJeton = {
  org?: string;
  scope?: Scope[];
  sujet?: 'personne' | 'service';
  app?: string;
  sub?: string;
  aud?: string | string[];
  iss?: string;
  /** Décalage en secondes par rapport à maintenant pour `exp` (défaut 300). */
  dureeS?: number;
  /** Décalage en secondes pour `iat` (défaut 0). */
  iatDecalS?: number;
};

export async function jeton(cle: Cle, o: OptionsJeton = {}): Promise<string> {
  const maintenant = Math.floor(Date.now() / 1000);
  const iat = maintenant + (o.iatDecalS ?? 0);
  const claims: Record<string, unknown> = {
    veridian_org: o.org ?? ORG,
    scope: o.scope ?? ['coffre:lecture'],
    veridian_sujet: o.sujet ?? 'service',
  };
  if (o.app !== undefined) claims.app = o.app;
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: cle.kid, typ: 'JWT' })
    .setIssuer(o.iss ?? ISS)
    .setAudience(o.aud ?? 'coffre')
    .setSubject(o.sub ?? 'compte-test')
    .setIssuedAt(iat)
    .setExpirationTime(iat + (o.dureeS ?? 300))
    .setJti(crypto.randomUUID())
    .sign(cle.privee);
}

export type Monde = {
  sql: DatabaseSync;
  env: Env;
  deps: Deps;
  alertes: Array<{ url: string; init?: RequestInit }>;
  /** La clé publique actuellement servie par le JWKS (modifiable pour les tests de révocation). */
  jwks: { keys: JWK[] };
  appeler(methode: string, chemin: string, o?: { jeton?: string; corps?: unknown; brut?: string }): Promise<{ statut: number; corps: any }>;
};

export function monde(cle: Cle, env: Partial<Env> = {}): Monde {
  reinitialiserCacheJwks();
  const { sql, db } = base();
  const alertes: Array<{ url: string; init?: RequestInit }> = [];
  const jwks = { keys: [cle.publique] as JWK[] };
  const complet: Env = {
    DB: db,
    COFFRE_MAITRE: MAITRE,
    COFFRE_ALERTE_SECRET: ALERTE_SECRET,
    JWKS_URL,
    ISSUER: ISS,
    ALERTE_URL,
    SEUIL_LECTURES_HEURE: '500',
    ...env,
  };
  const deps: Deps = {
    maintenant: () => Date.now(),
    fetch: async (url: string, init?: RequestInit) => {
      if (url === JWKS_URL) return new Response(JSON.stringify({ keys: jwks.keys }), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url === ALERTE_URL) {
        alertes.push({ url, init });
        return new Response('{}', { status: 202 });
      }
      return new Response('introuvable', { status: 404 });
    },
  };
  return {
    sql,
    env: complet,
    deps,
    alertes,
    jwks,
    async appeler(methode, chemin, o = {}) {
      const entetes: Record<string, string> = {};
      if (o.jeton) entetes.authorization = `Bearer ${o.jeton}`;
      let corps: string | undefined = o.brut;
      if (o.corps !== undefined) {
        entetes['content-type'] = 'application/json';
        corps = JSON.stringify(o.corps);
      }
      const r = await gerer(new Request(`https://coffre.test${chemin}`, { method: methode, headers: entetes, body: methode === 'GET' || methode === 'DELETE' ? undefined : corps }), complet, deps);
      const texte = await r.text();
      let x: unknown = texte;
      try {
        x = JSON.parse(texte);
      } catch {
        /* texte brut */
      }
      return { statut: r.status, corps: x };
    },
  };
}
