/**
 * Porte des routes d'envoi Gmail pour une app (VER-296, Notifuse) : un jeton `mcps_` d'un compte de service PLATEFORME portant `mail:envoi`.
 * La personne est désignée par son `hub_user_id` ; le compte Gmail relié est le sien (même adresse que son compte Veridian, vérifiée au
 * consentement). Le jeton Google ne quitte jamais le Hub. docs/CONTRAT-MAIL.md §4.1.
 */
import { NextResponse } from 'next/server';

import { PORTEE_MAIL_ENVOI, verifierJetonService } from '@/lib/mcp/comptes-service';
import { prisma } from '@/lib/prisma';
import { plafondGmail } from './send-gmail';
import { selectMailAccount, MailAccountNotFoundError } from './select-account';

export type Garde = { ok: true; compte: string } | { ok: false; reponse: NextResponse };

const refus = (code: string, status: number) => ({ ok: false as const, reponse: NextResponse.json({ error: code }, { status, headers: { 'cache-control': 'no-store' } }) });

export async function gardeServiceMail(request: Request): Promise<Garde> {
  const brut = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!brut) return refus('jeton_absent', 401);
  const j = await verifierJetonService(prisma, brut);
  if (!j) return refus('jeton_refuse', 401);
  if (j.tenantId !== null || !j.scopes.includes(PORTEE_MAIL_ENVOI)) return refus('portee_insuffisante', 403);
  return { ok: true, compte: j.compteId };
}

/** La personne (`users.id` d'Auth.js) d'un hub_user_id, ou null. */
export async function personneDe(hubUserId: string): Promise<{ id: string; email: string } | null> {
  if (!/^[0-9a-f-]{36}$/i.test(hubUserId)) return null;
  const u = await prisma.user.findFirst({ where: { supabaseUserId: hubUserId }, select: { id: true, email: true } });
  return u?.email ? { id: u.id, email: u.email } : null;
}

export type CompteRelie = { email: string; type: 'gratuit' | 'workspace'; account_id: string; needs_reauth: boolean; plafond_jour: number };

/** La boîte Gmail reliée pour l'envoi, ou null : son adresse (vérifiée par Google au consentement), son type et son plafond. */
export async function compteRelie(personne: { id: string; email: string }, mailAccountId?: string): Promise<CompteRelie | null> {
  try {
    const a = await selectMailAccount(personne.id, mailAccountId);
    // VER-296 : l'adresse de la BOÎTE reliée (prouvée par le consentement Google), pas celle du compte.
    const email = a.mailAddress ?? personne.email;
    const gratuit = /@(gmail|googlemail)\.com$/i.test(email);
    return { email, type: gratuit ? 'gratuit' : 'workspace', account_id: a.id, needs_reauth: a.mailSendNeedsReauth, plafond_jour: plafondGmail(email) };
  } catch (err) {
    if (err instanceof MailAccountNotFoundError || (err as { code?: string })?.code === 'provider_not_linked') return null;
    throw err;
  }
}
