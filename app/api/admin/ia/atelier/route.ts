/**
 * POST /api/admin/ia/atelier { tenant_id, ouvert } : le coupe-circuit de l'abonnement (moteur claude-code-abonnement) pour un
 * tenant. Depuis VER-278 (Robert, 29/11), l'atelier naît du clic « Connecter Claude » de l'utilisateur, sans liste ni
 * plafond par client : `ouvert: false` COUPE le tenant (`metadata.ia_atelier.coupe`, le chat et « Connecter Claude »
 * refusent), `ouvert: true` retire la coupe. Couper ne déconnecte pas le compte dans l'atelier.
 * GET : les tenants coupés et le plafond de sécurité global (ATELIERS_MAX). Admin seulement, audit `admin.ia.atelier`.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { authenticateAdmin } from '@/lib/admin/authenticate';
import { writeAuditLog } from '@/lib/admin/audit-log';
import { coupeDans, plafondAteliers } from '@/lib/ia/atelier-dispatch';
import { prisma } from '@/lib/prisma';
import { fusionnerMetadata } from '@/lib/tenants/metadata-fusion';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({ tenant_id: z.string().uuid(), ouvert: z.boolean() });

async function tenantsCoupes(): Promise<string[]> {
  const lignes = await prisma.tenant.findMany({
    where: { deletedAt: null, metadata: { path: ['ia_atelier', 'coupe'], equals: true } },
    select: { id: true, metadata: true },
  });
  return lignes.filter((l) => coupeDans(l.metadata)).map((l) => l.id);
}

export async function GET(req: NextRequest) {
  const garde = await authenticateAdmin(req);
  if (!garde.ok) return garde.response;
  return NextResponse.json({ plafond: plafondAteliers(), coupes: await tenantsCoupes() });
}

export async function POST(req: NextRequest) {
  const garde = await authenticateAdmin(req);
  if (!garde.ok) return garde.response;
  const r = Corps.safeParse(await req.json().catch(() => null));
  if (!r.success) return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  const t = await prisma.tenant.findUnique({ where: { id: r.data.tenant_id }, select: { id: true, deletedAt: true } });
  if (!t || t.deletedAt) return NextResponse.json({ error: 'tenant_inconnu' }, { status: 404 });
  // La seule clé ia_atelier, fusionnée par la base (26/11).
  await fusionnerMetadata(prisma, t.id, { ia_atelier: { coupe: !r.data.ouvert, le: new Date().toISOString(), par: 'admin' } });
  await writeAuditLog(prisma, { action: 'admin.ia.atelier', actor: 'admin', targetType: 'tenant', targetId: t.id, payload: { ouvert: r.data.ouvert } });
  return NextResponse.json({ tenant_id: t.id, ouvert: r.data.ouvert, coupe: !r.data.ouvert });
}
