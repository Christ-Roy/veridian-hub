/** POST { tenant, membres: [{ email, role? }] } : le propriétaire ou un admin invite des membres (écran Membres). Passe par `importerMembres`, comme `hub org importer`. */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { fermeeIci } from '@/lib/federation/session';
import { getCurrentUser, userUuid } from '@/lib/auth/get-user';
import { roleAuHub } from '@/lib/delegation/interrupteur';
import { LIMITE_IMPORT, importerMembres } from '@/lib/organisations/importer';
import { getHubBaseUrl } from '@/lib/mail/oauth-cookies';
import { prisma } from '@/lib/prisma';
import { IdTenant } from '@/lib/tenants/membres-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z
  .object({
    tenant: IdTenant,
    membres: z.array(z.object({ email: z.string().max(254), role: z.string().max(20).optional() })).min(1).max(LIMITE_IMPORT),
  })
  .strict();

export async function POST(request: NextRequest) {
  const base = getHubBaseUrl(request.url);
  if (request.headers.get('origin') !== base.origin) return NextResponse.json({ error: 'forbidden_origin' }, { status: 403 });
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  const c = Corps.safeParse(await request.json().catch(() => null));
  if (!c.success) return NextResponse.json({ error: 'invalid_payload' }, { status: 400 });
  const role = await roleAuHub(prisma, c.data.tenant, userUuid(user));
  if (role !== 'owner' && role !== 'admin') return NextResponse.json({ error: 'forbidden_role' }, { status: 403 });
  if (await fermeeIci(userUuid(user), c.data.tenant)) return NextResponse.json({ error: 'organisation_fournisseur' }, { status: 403 });
  const r = await importerMembres(prisma, { tenantId: c.data.tenant, membres: c.data.membres, acteur: `user:${userUuid(user)}` });
  if ('refus' in r) return NextResponse.json({ error: r.refus }, { status: 404 });
  return NextResponse.json({ lignes: r.lignes, organisation: r.organisation }, { headers: { 'Cache-Control': 'no-store' } });
}
