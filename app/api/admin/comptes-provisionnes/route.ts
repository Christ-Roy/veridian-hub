/**
 * Comptes provisionnés par Robert ou à sa demande (VER-279) : `hub comptes provisionnes`.
 *
 * GET  : la liste, en LECTURE SEULE (`lib/plans/comptes-provisionnes.ts`) : identifiants, plan par app et sa source, plan offert,
 *        abonnement Stripe en cours. Aucune adresse sans `?adresses=1` (dépôt public, CLI lu dans des transcriptions).
 * POST : la migration vers `provisionne_max`. `{ migrer: true, sauf_stripe: true }` rend le plan (simulation, rien n'est écrit) ;
 *        `appliquer: true` l'exécute. `sauf_stripe` est obligatoire : un compte avec un abonnement Stripe en cours n'est jamais migré.
 *        Un autre plan offert (`internal`, `lifetime_*`) non plus. Chaque compte migré laisse une trace d'audit, sans adresse.
 * Admin seulement.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { authenticateAdmin } from '@/lib/admin/authenticate';
import { resolveActor, writeAuditLog } from '@/lib/admin/audit-log';
import { buildNotifuseClient } from '@/lib/notifuse/admin-helpers';
import { lireComptesProvisionnes, planDeMigration } from '@/lib/plans/comptes-provisionnes';
import { provisionnerCompteMax, type ResultatProvision } from '@/lib/plans/provisionner';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const garde = await authenticateAdmin(req);
  if (!garde.ok) return garde.response;
  const adresses = req.nextUrl.searchParams.get('adresses') === '1';
  const comptes = await lireComptesProvisionnes(prisma, { adresses });
  return NextResponse.json({
    releve_le: new Date().toISOString(),
    total: comptes.length,
    avec_stripe_en_cours: comptes.filter((c) => c.stripe.en_cours).length,
    deja_provisionne_max: comptes.filter((c) => c.plan_offert === 'provisionne_max').length,
    comptes,
  });
}

const Corps = z.object({
  migrer: z.literal(true),
  sauf_stripe: z.literal(true),
  appliquer: z.boolean().default(false),
  // Comptes jamais touchés (une organisation hors chantier). Une valeur hors du relevé est refusée : une faute de frappe ne doit pas
  // laisser passer le compte qu'on voulait protéger.
  exclure: z.array(z.string().min(1).max(64)).max(500).default([]),
});

export async function POST(req: NextRequest) {
  const garde = await authenticateAdmin(req);
  if (!garde.ok) return garde.response;
  const parsed = Corps.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_payload', message: '{ migrer: true, sauf_stripe: true } requis : un abonné Stripe n\'est jamais migré.' },
      { status: 400 },
    );
  }
  const comptes = await lireComptesProvisionnes(prisma, { adresses: true });
  const inconnus = parsed.data.exclure.filter((id) => !comptes.some((c) => c.hub_user_id === id));
  if (inconnus.length > 0) {
    return NextResponse.json(
      { error: 'exclusion_inconnue', message: 'Un compte à exclure n\'est pas dans le relevé : rien n\'est migré.', inconnus },
      { status: 400 },
    );
  }
  const plan = planDeMigration(comptes, { exclure: parsed.data.exclure });
  if (!parsed.data.appliquer) {
    return NextResponse.json({ simulation: true, a_migrer: plan.a_migrer, sautes: plan.sautes, total: comptes.length });
  }

  const actor = resolveActor(req.headers, garde.sessionEmail);
  const notifuse = buildNotifuseClient();
  const issues: Array<{ hub_user_id: string; ok: boolean; plans?: ResultatProvision['plans']; apps?: ResultatProvision['apps']; erreur?: string }> = [];
  for (const hubUserId of plan.a_migrer) {
    const c = comptes.find((x) => x.hub_user_id === hubUserId);
    if (!c?.email) continue;
    try {
      const r = await provisionnerCompteMax(
        prisma,
        { hubUserId, email: c.email },
        { origine: 'admin', par: `${actor} (migration VER-279)` },
        { notifuse: notifuse instanceof NextResponse ? null : notifuse },
      );
      await writeAuditLog(prisma, {
        action: 'admin.compte.provisionne_max',
        actor,
        targetType: 'tenant',
        targetId: r.tenantId,
        payload: { hub_user_id: hubUserId, migration: true, plans: r.plans, apps: r.apps },
      });
      issues.push({ hub_user_id: hubUserId, ok: true, plans: r.plans, apps: r.apps });
    } catch (err) {
      issues.push({ hub_user_id: hubUserId, ok: false, erreur: err instanceof Error ? err.message.slice(0, 120) : 'erreur' });
    }
  }
  return NextResponse.json({ simulation: false, migres: issues, sautes: plan.sautes });
}
