/**
 * Les outils d'une organisation hors Veridian (lib/organisations/liens.ts), opérateur seulement (`hub org liens`).
 * GET : la liste. PUT { liens: [{ nom, url, description?, icone?, acces? }] } : la remplace, relue.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { resolveActor } from '@/lib/admin/audit-log';
import { authenticateAdmin } from '@/lib/admin/authenticate';
import { Liens, lireLiens, reglerLiens } from '@/lib/organisations/liens';
import { prisma } from '@/lib/prisma';
import { IdTenant } from '@/lib/tenants/membres-http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };
const rendre = (j: unknown, status = 200) => NextResponse.json(j, { status, headers: { 'Cache-Control': 'no-store' } });
const Corps = z.strictObject({ liens: Liens });

export async function GET(request: NextRequest, ctx: Ctx) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return garde.response;
  const id = IdTenant.safeParse((await ctx.params).id);
  if (!id.success) return rendre({ error: 'invalid' }, 400);
  return rendre({ liens: await lireLiens(prisma, id.data) });
}

export async function PUT(request: NextRequest, ctx: Ctx) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return garde.response;
  const id = IdTenant.safeParse((await ctx.params).id);
  const c = Corps.safeParse(await request.json().catch(() => null));
  if (!id.success) return rendre({ error: 'invalid' }, 400);
  if (!c.success) return rendre({ error: 'invalid', detail: c.error.issues.slice(0, 5).map((i) => ({ chemin: i.path.join('.'), message: i.message })) }, 400);
  const r = await reglerLiens(prisma, { tenantId: id.data, liens: c.data.liens, acteur: resolveActor(request.headers, garde.sessionEmail) });
  return 'refus' in r ? rendre({ error: r.refus }, 404) : rendre(r);
}
