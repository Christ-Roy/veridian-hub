/**
 * POST /api/admin/users/create
 *
 * Crée un user Hub sans attendre signup OAuth (mode service).
 * Idempotent : si l'email existe déjà, retourne le user existant.
 *
 * Auth : `authenticateAdmin` (session admin ou x-admin-secret).
 * Validation : Zod sur le body.
 * Audit : row `audit_log` action='admin.user.create' actor=<resolved>.
 *
 * VER-279 (Robert, 29/11) : un compte CRÉÉ ici est provisionné en `provisionne_max` (toutes les apps cochées, plan offert immunisé
 * contre Stripe et l'essai), sans geste après. Règle : `lib/plans/provisionne.ts` ; geste : `lib/plans/provisionner.ts`.
 * Un compte qui existait déjà n'est pas touché (la migration est `hub comptes provisionnes --migrer --sauf-stripe`). Un compte de
 * batterie ne l'est que sur `provisionne: true` ; `provisionne: false` refuse explicitement.
 *
 * Pattern d'usage type (skill agent IA) :
 *   curl -X POST https://app.veridian.site/api/admin/users/create \
 *     -H "x-admin-secret: $ADMIN_SECRET" \
 *     -d '{"email":"client@x.com","name":"Didier"}'
 */

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { prisma } from '@/lib/prisma';
import { upsertHubUser } from '@/lib/admin/users';
import { assurerTenantHub } from '@/lib/tenants/assurer';
import { writeAuditLog, resolveActor } from '@/lib/admin/audit-log';
import { authenticateAdmin } from '@/lib/admin/authenticate';
import { buildNotifuseClient } from '@/lib/notifuse/admin-helpers';
import { doitProvisionner, origineDe } from '@/lib/plans/provisionne';
import { provisionnerCompteMax, type ResultatProvision } from '@/lib/plans/provisionner';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z.object({
  email: z.string().email(),
  // name affiché dans le dashboard, exports CSV, emails. React échappe par
  // défaut mais on bloque quand même les chars contrôle et < > pour les
  // downstream (CSV injection via =, +, -, @ → mitigé séparément côté export).
  name: z
    .string()
    .min(1)
    .max(120)
    .refine((s) => !/[\x00-\x1f<>]/.test(s), {
      message: 'name: no control characters or < >',
    })
    .optional(),
  supabaseUserId: z.string().uuid().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  provisionne: z.boolean().optional(),
  // L'organisation Hub du compte, créée s'il n'en a pas (12/12 : un compte de test, jamais provisionné, n'en avait aucune ;
  // `grant-plan` répondait « No tenant found » et Analytics ne pouvait pas prouver son correctif en prod).
  organisation: z.boolean().optional(),
  /**
   * Adresse de TEST prouvée d'office (VER-283, 12/12 : les espaces jetables de twenty-admin naissent au Hub, puis s'ouvrent
   * par `hub open`, qui exige une adresse prouvée). Seulement `e2e-…@test.veridian.site` : jamais l'adresse d'une personne ;
   * le préfixe `e2e-` fait compter le compte comme reste de test par `hub reconcile` tant qu'il n'est pas retiré.
   */
  adresse_de_test_prouvee: z.boolean().optional(),
});

/** Seule forme d'adresse qu'un administrateur peut déclarer prouvée sans preuve : un compte de test du domaine de test. */
const ADRESSE_TEST_PROUVABLE = /^e2e-[a-z0-9][a-z0-9.-]{0,62}@test\.veridian\.site$/;

export async function POST(request: NextRequest) {
  const authResult = await authenticateAdmin(request);
  if (!authResult.ok) return authResult.response;

  const json = await request.json().catch(() => null);
  const parsed = bodySchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'invalid_payload', issues: parsed.error.issues },
      { status: 400 }
    );
  }

  const { provisionne: demande, organisation: avecOrganisation, adresse_de_test_prouvee: prouver, ...entree } = parsed.data;
  if (prouver && !ADRESSE_TEST_PROUVABLE.test(entree.email.toLowerCase())) {
    return NextResponse.json({ error: 'adresse_non_test', detail: 'seule une adresse e2e-…@test.veridian.site se déclare prouvée' }, { status: 400 });
  }
  const result = await upsertHubUser(prisma, entree);
  if (prouver) await prisma.user.updateMany({ where: { id: result.userId, emailVerified: null }, data: { emailVerified: new Date() } });
  const actor = resolveActor(request.headers, authResult.sessionEmail);

  // Seul un compte créé à l'instant est provisionné ; un échec se dit dans la réponse, le compte reste créé.
  let provision: ResultatProvision | { erreur: string } | null = null;
  if (result.created && doitProvisionner(result.email, demande)) {
    const notifuse = buildNotifuseClient();
    provision = await provisionnerCompteMax(
      prisma,
      { hubUserId: result.supabaseUserId, email: result.email, name: entree.name ?? null },
      { origine: origineDe(request.headers), par: actor },
      { notifuse: notifuse instanceof NextResponse ? null : notifuse },
    ).catch((err: unknown) => {
      console.error(JSON.stringify({ tag: '[provision][max]', level: 'error', hub_user_id: result.supabaseUserId, error: err instanceof Error ? err.message.slice(0, 160) : 'erreur' }));
      return { erreur: 'provision_echouee' };
    });
  }

  const organisation = avecOrganisation
    ? { tenant_id: await assurerTenantHub(prisma, result.email, result.supabaseUserId, entree.name ?? null) }
    : null;

  await writeAuditLog(prisma, {
    action: 'admin.user.create',
    actor,
    targetType: 'user',
    targetId: result.userId,
    payload: {
      email: result.email,
      already_existed: result.alreadyExisted,
      metadata: parsed.data.metadata,
      organisation,
      ...(prouver ? { adresse_de_test_prouvee: true } : {}),
      provisionne: provision && 'tenantId' in provision ? { plan: 'provisionne_max', origine: provision.origine, tenant_id: provision.tenantId } : provision,
    },
  });

  return NextResponse.json({
    user_id: result.userId,
    supabase_user_id: result.supabaseUserId,
    email: result.email,
    created: result.created,
    already_existed: result.alreadyExisted,
    ...(organisation ? { organisation } : {}),
    provisionne:
      provision && 'tenantId' in provision
        ? { plan: 'provisionne_max', origine: provision.origine, tenant_id: provision.tenantId, plans: provision.plans, apps: provision.apps }
        : provision ?? { plan: null, raison: result.created ? 'refus_explicite_ou_compte_de_test' : 'compte_existant' },
  });
}
