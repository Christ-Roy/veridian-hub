/**
 * POST /api/oidc/interne/fin-session (docs/OIDC-FOURNISSEUR.md, interface interne). Appelée par la tâche `hub-oidc` quand une app
 * termine sa session (`end_session`, « Se déconnecter des applications Veridian »), avec l'en-tête `cookie` du navigateur tel quel.
 * Signée (lib/oidc/signature.ts), sinon 401 sans un mot. Révoque CÔTÉ SERVEUR la session du Hub de ce navigateur : effacer le cookie
 * ne suffisait pas, une copie gardée ailleurs rentrait encore (12/12, faille mesurée par Analytics). Réponse : `{"connecte": false}`.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { getToken } from 'next-auth/jwt';

import { secureCookiesEnabled, sessionCookieName } from '@/lib/auth/impersonation';
import { revoquerSession } from '@/lib/auth/session-revocation';
import { prisma } from '@/lib/prisma';
import { lireSigne, panne, pasDeCache } from '@/lib/oidc/requete';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({}).strict();

export async function POST(request: Request) {
  const e = await lireSigne(request, Corps, 'fin-session');
  if (!e.ok) return e.reponse;
  try {
    // Le jeton brut du cookie (morceaux compris), jamais exposé au navigateur : son `sid` n'est lu qu'ici et dans auth.ts.
    const secure = secureCookiesEnabled();
    const nom = sessionCookieName(secure);
    const token = process.env.AUTH_SECRET ? await getToken({ req: request, secret: process.env.AUTH_SECRET, secureCookie: secure, cookieName: nom, salt: nom }).catch(() => null) : null;
    const revoquee = token ? await revoquerSession(prisma, token) : false;
    console.info(JSON.stringify({ tag: '[oidc][fin-session]', level: 'info', revoquee, ts: new Date().toISOString() }));
    return NextResponse.json({ connecte: false }, { headers: pasDeCache });
  } catch (err) {
    return panne('fin-session', err);
  }
}
