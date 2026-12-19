/**
 * GET /api/mail/gmail/comptes?hub_user_id=<uuid> (VER-297, docs/CONTRAT-MAIL.md §4.1) : les boîtes Gmail que la personne a reliées pour
 * l'envoi, et la limite de son plan (null = illimité). Notifuse crée un profil par boîte au retour du consentement (idempotent par
 * account_id). Compte de service plateforme `mail:envoi`. 404 `personne_inconnue`.
 */
import { NextResponse } from 'next/server';

import { comptesDe, limiteProfils } from '@/lib/mail/profils';
import { gardeServiceMail, personneDe } from '@/lib/mail/service-envoi';
import { espaceDuCompte } from '@/lib/tenants/espace-du-compte';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const g = await gardeServiceMail(request);
  if (!g.ok) return g.reponse;
  const hubUserId = new URL(request.url).searchParams.get('hub_user_id') ?? '';
  const personne = await personneDe(hubUserId);
  if (!personne) return NextResponse.json({ error: 'personne_inconnue' }, { status: 404, headers: { 'cache-control': 'no-store' } });
  const organisation = await espaceDuCompte(prisma, hubUserId).catch(() => null);
  return NextResponse.json(
    { comptes: await comptesDe(personne.id), limite: await limiteProfils(organisation?.tenantId) },
    { headers: { 'cache-control': 'no-store' } },
  );
}
