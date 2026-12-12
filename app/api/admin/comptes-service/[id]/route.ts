/** Révocation d'un compte de service PLATEFORME par l'administration (VER-283). Ses jetons `mcps_` encore valides sont refusés aussitôt. */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { resolveActor } from '@/lib/admin/audit-log';
import { authenticateAdmin } from '@/lib/admin/authenticate';
import { revoquerCompte } from '@/lib/mcp/comptes-service';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await authenticateAdmin(request);
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) return NextResponse.json({ error: 'id_invalide' }, { status: 400 });
  const ok = await revoquerCompte(prisma, { id, tenantId: null, acteur: resolveActor(request.headers, auth.sessionEmail) });
  if (!ok) return NextResponse.json({ error: 'compte_introuvable' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return NextResponse.json({ revoque: true }, { headers: { 'Cache-Control': 'no-store' } });
}
