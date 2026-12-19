/**
 * GET /api/mail/gmail/compte?hub_user_id=<uuid>[&account_id=<id>] (VER-296, docs/CONTRAT-MAIL.md §4.1) : le compte Gmail que la personne a
 * relié pour l'envoi, pour que l'app (Notifuse) crée son profil d'envoi au retour du consentement. Compte de service plateforme `mail:envoi`.
 * 200 `{ email, type, account_id, needs_reauth, plafond_jour }` · 404 `non_relie` · 401/403 jeton.
 */
import { NextResponse } from 'next/server';

import { compteRelie, gardeServiceMail, personneDe } from '@/lib/mail/service-envoi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const g = await gardeServiceMail(request);
  if (!g.ok) return g.reponse;
  const u = new URL(request.url);
  const personne = await personneDe(u.searchParams.get('hub_user_id') ?? '');
  const compte = personne ? await compteRelie(personne, u.searchParams.get('account_id') ?? undefined) : null;
  if (!compte) return NextResponse.json({ error: 'non_relie' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  return NextResponse.json(compte, { headers: { 'cache-control': 'no-store' } });
}
