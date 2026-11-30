/**
 * GET  /api/admin/tenants/[id]/sites-propres : les domaines propres de l'organisation.
 * POST /api/admin/tenants/[id]/sites-propres { domaines: string[] } : les remplace (liste vide : plus rien n'est relayé).
 * Seules les visites de ces sites passent par la liaison Analytics vers CRM (lib/evenements/sites-propres.ts, parente 30/11). Admin seul.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { resolveActor, writeAuditLog } from '@/lib/admin/audit-log';
import { authenticateAdmin } from '@/lib/admin/authenticate';
import { hote, sitesPropres } from '@/lib/evenements/sites-propres';
import { prisma } from '@/lib/prisma';
import { fusionnerMetadata } from '@/lib/tenants/metadata-fusion';
import { IdTenant } from '@/lib/tenants/membres-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.strictObject({ domaines: z.array(z.string().max(253)).max(50) });

async function tenantDe(request: NextRequest, params: Promise<{ id: string }>) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return { reponse: garde.response };
  const id = IdTenant.safeParse((await params).id);
  if (!id.success) return { reponse: NextResponse.json({ error: 'invalid' }, { status: 400 }) };
  const t = await prisma.tenant.findFirst({ where: { id: id.data, deletedAt: null }, select: { id: true, metadata: true } });
  if (!t) return { reponse: NextResponse.json({ error: 'tenant_introuvable' }, { status: 404 }) };
  return { t, admin: garde.admin };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const r = await tenantDe(request, params);
  if ('reponse' in r) return r.reponse;
  return NextResponse.json({ domaines: sitesPropres(r.t.metadata) });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const r = await tenantDe(request, params);
  if ('reponse' in r) return r.reponse;
  const c = Corps.safeParse(await request.json().catch(() => null));
  if (!c.success) return NextResponse.json({ error: 'invalid' }, { status: 400 });
  const domaines = c.data.domaines.map(hote);
  if (domaines.some((d) => d === null)) return NextResponse.json({ error: 'domaine_invalide' }, { status: 400 });
  const propres = Array.from(new Set(domaines as string[])).sort();
  await fusionnerMetadata(prisma as never, r.t.id, { sites_propres: propres });
  await writeAuditLog(prisma, { action: 'admin.tenant.sites_propres', actor: resolveActor(request.headers, r.admin ? r.admin.email : null), targetType: 'tenant', targetId: r.t.id, payload: { domaines: propres } });
  return NextResponse.json({ domaines: propres });
}
