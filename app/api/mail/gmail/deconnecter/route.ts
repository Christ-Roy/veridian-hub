/**
 * POST /api/mail/gmail/deconnecter `{ hub_user_id, account_id }` (VER-297, docs/CONTRAT-MAIL.md §4.1) : la boîte reliée par CETTE
 * personne est révoquée chez Google puis effacée (jetons compris). 200 `{ revocation }` · 404 `non_relie` (déjà partie, ou pas à elle).
 * Compte de service plateforme `mail:envoi`.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { MAIL_PROVIDER } from '@/lib/mail/gmail-oauth';
import { revoquerGmail } from '@/lib/mail/revoquer-gmail';
import { gardeServiceMail, personneDe } from '@/lib/mail/service-envoi';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({ hub_user_id: z.string().uuid(), account_id: z.string().min(1).max(64) });

export async function POST(request: Request) {
  const g = await gardeServiceMail(request);
  if (!g.ok) return g.reponse;
  const p = Corps.safeParse(await request.json().catch(() => null));
  if (!p.success) return NextResponse.json({ error: 'invalid_payload' }, { status: 400 });
  const personne = await personneDe(p.data.hub_user_id);
  const compte = personne
    ? await prisma.account.findFirst({
        where: { id: p.data.account_id, userId: personne.id, provider: MAIL_PROVIDER },
        select: { id: true, provider: true, providerAccountId: true, refresh_token: true },
      })
    : null;
  if (!compte) return NextResponse.json({ error: 'non_relie' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  const revoquee = await revoquerGmail(compte);
  await prisma.account.deleteMany({ where: { id: compte.id } });
  console.info(JSON.stringify({ tag: '[mail][deconnexion-app]', service: g.compte, revoquee }));
  return NextResponse.json({ revocation: revoquee === null ? 'rien_a_revoquer' : revoquee ? 'faite' : 'non_confirmee' }, { headers: { 'cache-control': 'no-store' } });
}
