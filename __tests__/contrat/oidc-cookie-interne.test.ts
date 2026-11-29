// @vitest-environment node
/**
 * Contrat : `hub-oidc` appelle `/api/oidc/interne/session` en http sur 127.0.0.1:3000, avec le cookie du navigateur tel quel
 * (`__Secure-authjs.session-token`, posé en https). `auth()` doit le lire : le nom du cookie se décide sur `AUTH_URL` (https, rendu
 * par le job), jamais sur le protocole de la requête interne. Sinon tout sortirait `connecte: false`, en silence.
 *
 * next-auth se charge hors de Vite (il importe `next/server` sans extension) : on rejoue donc à l'identique son `getSession`
 * (next-auth/lib/index.js, épinglé ci-dessous) avec le vrai `@auth/core` qu'il embarque. Contrôle : sans `AUTH_URL`, le même appel
 * ne lit plus la session ; la mesure voit donc bien le nom du cookie. Environnement node : le `Request` de happy-dom retire l'en-tête
 * `cookie` (en-tête interdit d'un navigateur), celui de Node le garde, comme le serveur Next.
 */
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { encode } from 'next-auth/jwt';

const SECRET = 'secret-de-test-assez-long-pour-auth-js-0123456789';
const NOM = '__Secure-authjs.session-token';
const NEXT_AUTH = realpathSync(join(process.cwd(), 'node_modules', 'next-auth'));

type Coeur = {
  Auth: (r: Request, c: Record<string, unknown>) => Promise<Response>;
  createActionURL: (a: string, p: string | null, h: Headers, e: NodeJS.ProcessEnv, c: Record<string, unknown>) => URL;
};
const coeur = (): Promise<Coeur> => import(pathToFileURL(join(dirname(NEXT_AUTH), '@auth', 'core', 'index.js')).href);

/** `getSession` de next-auth, mot pour mot : URL d'action depuis l'environnement, requête qui ne porte que le cookie. */
async function lire(env: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries({ AUTH_URL: undefined, NEXTAUTH_URL: undefined, ...env })) vi.stubEnv(k, v as string);
  const { Auth, createActionURL } = await coeur();
  const jeton = await encode({ token: { uid: 'u-oidc', authAt: 1_764_400_000 }, secret: SECRET, salt: NOM });
  // Ce que reçoit le Next derrière 127.0.0.1:3000 : hôte local, http, le cookie du navigateur tel quel.
  const entetes = new Headers({ host: '127.0.0.1:3000', 'x-forwarded-proto': 'http', cookie: `${NOM}=${jeton}` });
  const config = { secret: SECRET, trustHost: true, basePath: '/api/auth', providers: [], session: { strategy: 'jwt' }, callbacks: { session: ({ token }: { token: { uid?: string } }) => ({ user: { id: token.uid } }) } };
  const url = createActionURL('session', entetes.get('x-forwarded-proto'), entetes, process.env, config);
  const r = await Auth(new Request(url, { headers: { cookie: entetes.get('cookie') ?? '' } }), config);
  return r.ok ? ((await r.json()) as { user?: { id?: string } } | null) : null;
}

afterEach(() => vi.unstubAllEnvs());

describe('cookie de session lu par la route interne OIDC (appel http sur 127.0.0.1)', () => {
  it('next-auth construit toujours l’URL de session depuis l’environnement (sinon ce rejeu ne prouve plus rien)', () => {
    const src = readFileSync(join(NEXT_AUTH, 'lib', 'index.js'), 'utf8');
    expect(src).toMatch(/createActionURL\("session",[\s\S]{0,200}headers\.get\("x-forwarded-proto"\), headers, process\.env, config\)/);
    expect(src).toMatch(/new Request\(url, \{\s*headers: \{ cookie: headers\.get\("cookie"\) \?\? "" \},?\s*\}\)/);
  });

  it('AUTH_URL en https : __Secure-authjs.session-token est lu, même sur une requête http locale', async () => {
    expect((await lire({ AUTH_URL: 'https://app.veridian.site' }))?.user?.id).toBe('u-oidc');
  });

  it('contrôle : sans AUTH_URL, la requête http locale cherche authjs.session-token et ne voit aucune session', async () => {
    expect((await lire({}))?.user?.id).toBeUndefined();
  });

  it('le job de prod rend AUTH_URL en https', () => {
    expect(readFileSync('deploy/hub.nomad.hcl', 'utf8')).toMatch(/^AUTH_URL=https:\/\//m);
  });
});
