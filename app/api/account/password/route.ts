/**
 * POST /api/account/password
 *
 * Change le mot de passe du user authentifié (Auth.js v5).
 * Le password est stocké (PBKDF2-SHA256, lib/auth/mot-de-passe-hash) dans `Account.access_token` pour le
 * provider 'credentials' (cf. auth.ts).
 *
 * Body : { newPassword: string (8 à 72, lib/auth/password-policy), oldPassword?: string (exigé si un mot de passe existe) }
 *
 * Cas d'usage :
 * - User a un Account 'credentials' -> ancien mot de passe exigé (CASA 2.4.1), puis update access_token
 * - User n'a PAS encore d'Account 'credentials' (login Google uniquement)
 *   -> on en crée un, ce qui leur permet de se login aussi par
 *   email/password à l'avenir.
 */

import { denyIfImpersonated, denyUnlessRecentAuth, PREUVE_COMPTE_S } from '@/lib/auth/recent-auth';
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/auth/password-policy';
import { revokeAllSessions } from '@/lib/auth/session-revocation';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { requireUser } from '@/lib/auth/get-user';
import { comparerMotDePasse, hacherMotDePasse } from '@/lib/auth/mot-de-passe-hash';
import { prisma } from '@/lib/prisma';

const bodySchema = z.object({
  // D11 : mêmes bornes qu'à l'inscription. Au-delà de 72 octets, le reste n'ajoute rien (limite historique de bcrypt, gardée).
  newPassword: z
    .string()
    .min(PASSWORD_MIN, `Le mot de passe doit contenir au moins ${PASSWORD_MIN} caractères.`)
    .max(PASSWORD_MAX, `Le mot de passe doit contenir au plus ${PASSWORD_MAX} caractères.`),
  // CASA 2.4.1 : exigé dès qu'un mot de passe existe déjà. Absent pour un compte sans mot de passe (login Google).
  oldPassword: z.string().max(PASSWORD_MAX).optional(),
});

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch (resp) {
    if (resp instanceof Response) return resp;
    throw resp;
  }

  const interdite = await denyIfImpersonated();
  if (interdite) return interdite;
  const denied = await denyUnlessRecentAuth(PREUVE_COMPTE_S);
  if (denied) return denied;

  const json = await req.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid input' },
      { status: 400 },
    );
  }

  const { newPassword, oldPassword } = parsed.data;
  const hash = await hacherMotDePasse(newPassword);

  // Cherche un account credentials existant pour ce user
  const credentialsAccount = await prisma.account.findFirst({
    where: {
      userId: user.id,
      provider: 'credentials',
    },
  });

  if (credentialsAccount) {
    if (credentialsAccount.access_token) {
      // CASA 2.4.1 : l'ancien mot de passe est exigé. Sans lui, ou faux : rien n'est changé ni révoqué.
      if (!oldPassword) {
        return NextResponse.json({ error: 'ancien_mot_de_passe_requis' }, { status: 403 });
      }
      const ancien = await comparerMotDePasse(oldPassword, credentialsAccount.access_token);
      if (!ancien.valide) {
        return NextResponse.json({ error: 'ancien_mot_de_passe_incorrect' }, { status: 403 });
      }
      // Vérifie que le nouveau password est différent de l'ancien (UX classique)
      if (oldPassword === newPassword) {
        return NextResponse.json(
          { error: 'Le nouveau mot de passe doit être différent de l’actuel.' },
          { status: 400 },
        );
      }
    }

    await prisma.account.update({
      where: { id: credentialsAccount.id },
      data: { access_token: hash },
    });
  } else {
    // Pas encore d'account credentials -> on en crée un (utile pour les
    // users Google qui veulent activer un fallback password)
    await prisma.account.create({
      data: {
        userId: user.id,
        type: 'credentials',
        provider: 'credentials',
        providerAccountId: user.email,
        access_token: hash,
      },
    });
  }

  // D11 : un lien de reset encore en attente ne doit pas survivre à un changement par les réglages.
  await prisma.verificationToken.deleteMany({ where: { identifier: user.email } });

  // Un mot de passe changé coupe toutes les sessions, y compris celle-ci et celles des apps.
  const { appsEnEchec } = await revokeAllSessions(prisma, user);

  return NextResponse.json({ ok: true, reconnect: true, apps_failed: appsEnEchec });
}
