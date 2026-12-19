// POST /api/auth/mfa/prouver/valider : saisit le code reçu et prouve la MFA DANS LA MÊME session (VER-298, 3.3.1).
// La session n'est pas recréée : son jeton est relu, `authAt` et `mfaAt` passent à maintenant, et le `sid` ne change pas.
// Pas de déconnexion. Une session d'emprunt ou ouverte par le fournisseur d'une organisation ne se prouve pas ici.

import { NextResponse } from 'next/server';
import { decode, encode } from 'next-auth/jwt';
import { z } from 'zod';

import { authConfig } from '@/auth.config';
import { auth } from '@/auth';
import { verifyMfaCode } from '@/lib/mfa';
import { refusPreuveMfa } from '@/lib/auth/mfa-preuve';
import { secureCookiesEnabled, sessionCookieName } from '@/lib/auth/impersonation';

export const dynamic = 'force-dynamic';

const bodySchema = z.object({ code: z.string().regex(/^\d{6}$/) });

export async function POST(request: Request) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    return NextResponse.json({ ok: false, error: 'misconfigured' }, { status: 500 });
  }
  const session = await auth();
  const uid = session?.user?.id;
  if (!uid) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const refus = refusPreuveMfa(session);
  if (refus) return refus;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'invalid_payload' }, { status: 400 });
  }
  if (!(await verifyMfaCode(uid, parsed.data.code))) {
    return NextResponse.json({ ok: false, error: 'invalid_code' }, { status: 401 });
  }

  // Le jeton de la session en cours, relu à l'identique puis réémis avec les nouvelles dates.
  const secure = secureCookiesEnabled();
  const nom = sessionCookieName(secure);
  const jeton = lireCookie(request.headers.get('cookie'), nom);
  const salt = sessionCookieName();
  const token = jeton ? await decode({ token: jeton, secret, salt }) : null;
  if (!token || token.uid !== uid) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const refusJeton = refusPreuveMfa({ user: { federe: token.federe === true, impersonated: token.impersonated === true } });
  if (refusJeton) return refusJeton;

  const nowS = Math.floor(Date.now() / 1000);
  const neuf = await encode({ salt, secret, maxAge: authConfig.session.maxAge, token: { ...token, authAt: nowS, mfaAt: nowS } });
  // Même session (même `sid`) : la preuve date la connexion et la MFA à maintenant (contrat authat-creation-session).
  const res = NextResponse.json({ ok: true });
  res.cookies.set(nom, neuf, {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: authConfig.session.maxAge,
  });
  return res;
}

/** Valeur d'un cookie dans l'en-tête `Cookie`, sans parseur : le nom est connu, la valeur est opaque. */
function lireCookie(entete: string | null, nom: string): string | null {
  for (const morceau of (entete ?? '').split(';')) {
    const i = morceau.indexOf('=');
    if (i > 0 && morceau.slice(0, i).trim() === nom) return morceau.slice(i + 1).trim();
  }
  return null;
}
