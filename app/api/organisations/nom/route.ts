/** PATCH { tenant, nom_affiche } : renomme l'organisation (formulaire Paramètres). Seul propriétaire, passe par `reglerOrganisation`. */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { fermeeIci } from '@/lib/federation/session';
import { getCurrentUser, userUuid } from '@/lib/auth/get-user';
import { roleAuHub } from '@/lib/delegation/interrupteur';
import { getHubBaseUrl } from '@/lib/mail/oauth-cookies';
import { reglerOrganisation } from '@/lib/organisations/reglage';
import { prisma } from '@/lib/prisma';
import { IdTenant } from '@/lib/tenants/membres-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({ tenant: IdTenant, nom_affiche: z.string().trim().min(1).max(80) }).strict();

export async function PATCH(request: NextRequest) {
  const base = getHubBaseUrl(request.url);
  if (request.headers.get('origin') !== base.origin) return NextResponse.json({ error: 'forbidden_origin' }, { status: 403 });
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  const c = Corps.safeParse(await request.json().catch(() => null));
  if (!c.success) return NextResponse.json({ error: 'invalid_payload' }, { status: 400 });
  const role = await roleAuHub(prisma, c.data.tenant, userUuid(user));
  if (role !== 'owner') return NextResponse.json({ error: 'forbidden_not_owner' }, { status: 403 });
  if (await fermeeIci(userUuid(user), c.data.tenant)) return NextResponse.json({ error: 'organisation_fournisseur' }, { status: 403 });
  const r = await reglerOrganisation(prisma, { tenantId: c.data.tenant, reglage: { nom_affiche: c.data.nom_affiche }, acteur: `user:${userUuid(user)}` });
  if ('refus' in r) return NextResponse.json({ error: r.refus }, { status: 404 });
  return NextResponse.json({ nom: c.data.nom_affiche });
}
