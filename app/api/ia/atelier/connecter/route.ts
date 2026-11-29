/**
 * « Connecter Claude » en libre-service (VER-278, Robert 29/11) : le clic de l'utilisateur crée l'atelier de son espace, sans
 * aucun geste de notre part ; il branche ensuite son abonnement par le parcours de code (`/api/ia/abonnement`).
 *
 * POST { tenant_id? } : crée l'atelier s'il n'existe pas (dispatch du job paramétré Nomad), idempotent. Rend
 *   { etat: 'ne' | 'naissance', tenant_id }. Session du Hub, adresse prouvée, membre de l'espace, même origine, plafond par
 *   compte (compteur partagé), audit `ia.atelier.connecter`.
 * GET ?tenant_id= : l'état sans rien créer ('rien' | 'naissance' | 'ne' | 'coupe'), pour l'écran qui attend la naissance.
 */
import { NextResponse, type NextRequest } from 'next/server';

import { writeAuditLog } from '@/lib/admin/audit-log';
import { RateLimiter } from '@/lib/auth/rate-limit';
import { adresseAtelierDuTenant } from '@/lib/ia/atelier';
import { connecterAtelier, etatAtelier } from '@/lib/ia/atelier-dispatch';
import { espaceAtelier } from '@/lib/ia/atelier-espace';
import { contexteUtilisateur } from '@/lib/ia/contexte';
import { refusSiCroisee } from '@/lib/ia/requete';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** 10 créations demandées par compte et par 10 minutes ; la lecture d'état, 120 (l'écran la relit toutes les 3 s). */
export const connecterLimiter = new RateLimiter({ name: 'ia-atelier-connecter', capacity: 10, windowMs: 10 * 60_000 });
export const etatLimiter = new RateLimiter({ name: 'ia-atelier-etat', capacity: 120, windowMs: 10 * 60_000 });

const frais = (id: string) => adresseAtelierDuTenant(id, process.env, { frais: true });
const trop = (s: number) => NextResponse.json({ error: 'trop_de_demandes' }, { status: 429, headers: { 'Retry-After': String(s) } });

export async function POST(req: NextRequest) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const plafond = await connecterLimiter.enforce(c.hubUserId);
  if (!plafond.ok) return trop(plafond.retryAfterSeconds);
  const corps = (await req.json().catch(() => ({}))) as { tenant_id?: unknown } | null;
  const espace = await espaceAtelier(c, corps?.tenant_id);
  if (espace instanceof NextResponse) return espace;

  const r = await connecterAtelier(prisma as never, espace.tenantId, frais);
  await writeAuditLog(prisma, {
    action: 'ia.atelier.connecter',
    actor: c.email,
    targetType: 'tenant',
    targetId: espace.tenantId,
    payload: r.ok ? { etat: r.etat, ...(r.etat === 'naissance' ? { job: r.job, dispatche: r.dispatche } : {}) } : { refus: r.code },
  });
  if (!r.ok) return NextResponse.json({ error: r.code }, { status: r.statut });
  return NextResponse.json({ etat: r.etat, tenant_id: espace.tenantId });
}

export async function GET(req: NextRequest) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const plafond = await etatLimiter.enforce(c.hubUserId);
  if (!plafond.ok) return trop(plafond.retryAfterSeconds);
  const espace = await espaceAtelier(c, req.nextUrl.searchParams.get('tenant_id') ?? undefined);
  if (espace instanceof NextResponse) return espace;
  return NextResponse.json({ etat: await etatAtelier(prisma as never, espace.tenantId, frais), tenant_id: espace.tenantId });
}
