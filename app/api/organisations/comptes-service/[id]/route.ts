/**
 * Révocation d'un compte de service (VER-283). `?tenant=<uuid>` : compte d'organisation (propriétaire ou admin). Sans `tenant` :
 * compte plateforme (administrateur de plateforme). Une ligne d'audit par révocation.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { revoquerCompte } from '@/lib/mcp/comptes-service';
import { gardeOrganisation, gardePlateforme, gardeSession } from '@/lib/mcp/comptes-service-http';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const uuid = z.string().uuid();

export async function DELETE(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const base = await gardeSession(request, true);
  if (!base.ok) return base.response;
  const { id } = await ctx.params;
  if (!uuid.safeParse(id).success) return NextResponse.json({ error: 'id_invalide' }, { status: 400 });
  const brut = request.nextUrl.searchParams.get('tenant');
  let tenantId: string | null = null;
  if (brut) {
    const t = uuid.safeParse(brut);
    if (!t.success) return NextResponse.json({ error: 'tenant_invalide' }, { status: 400 });
    const g = await gardeOrganisation(base, t.data);
    if (!g.ok) return g.response;
    tenantId = t.data;
  } else {
    const g = gardePlateforme(base);
    if (!g.ok) return g.response;
  }
  const ok = await revoquerCompte(prisma, { id, tenantId, acteur: base.moi });
  if (!ok) return NextResponse.json({ error: 'compte_introuvable' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return NextResponse.json({ revoque: true }, { headers: { 'Cache-Control': 'no-store' } });
}
