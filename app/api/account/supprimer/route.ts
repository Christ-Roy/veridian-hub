/**
 * POST /api/account/supprimer : la personne supprime SON compte et révoque tous les accès qu'elle a donnés (VER-291 ; exigence de Google pour
 * les portées Gmail, droit à l'effacement du RGPD). Écran : Réglages, « Vos données ». Même chemin que l'admin (lib/comptes/supprimer.ts).
 *
 * Gardes : session, pas d'emprunt, preuve de connexion de moins de 24 h, adresse retapée à l'identique. Refus net (409) s'il reste un
 * abonnement Stripe en cours ou une organisation possédée qui a d'autres membres : la page dit quoi faire.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { requireUser } from '@/lib/auth/get-user';
import { denyIfImpersonated, denyUnlessRecentAuth, PREUVE_COMPTE_S } from '@/lib/auth/recent-auth';
import { obstacleSuppression, supprimerCompte } from '@/lib/comptes/supprimer';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({ confirmation: z.string().trim().min(3).max(320) });

export async function POST(req: Request) {
  let user;
  try {
    user = await requireUser();
  } catch (resp) {
    if (resp instanceof Response) return resp;
    throw resp;
  }
  const emprunt = await denyIfImpersonated();
  if (emprunt) return emprunt;
  const preuve = await denyUnlessRecentAuth(PREUVE_COMPTE_S);
  if (preuve) return preuve;

  const p = Corps.safeParse(await req.json().catch(() => null));
  const compte = await prisma.user.findUnique({ where: { id: user.id }, select: { id: true, email: true, supabaseUserId: true } });
  if (!compte?.email) return NextResponse.json({ error: 'compte_introuvable' }, { status: 404 });
  if (!p.success || p.data.confirmation.toLowerCase() !== compte.email.toLowerCase()) {
    return NextResponse.json({ error: 'confirmation', message: 'Retapez exactement votre adresse email pour confirmer.' }, { status: 400 });
  }

  const obstacle = await obstacleSuppression(compte.supabaseUserId);
  if (obstacle) return NextResponse.json({ error: obstacle.raison, ...obstacle }, { status: 409 });

  const s = await supprimerCompte({ user: compte, email: compte.email, action: 'compte.supprime', acteur: 'self', motif: 'demande de la personne' });
  console.info(JSON.stringify({ tag: '[compte][supprime]', par: 'self', actions: s.actions.length, apps: s.apps.map((a) => `${a.app}:${a.ok ? 'ok' : 'echec'}`) }));
  return NextResponse.json({ ok: true, apps: s.apps.map((a) => ({ app: a.app, ok: a.ok })) });
}
