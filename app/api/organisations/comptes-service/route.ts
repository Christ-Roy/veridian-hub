/**
 * Comptes de service (VER-283, docs/CONTRAT-CLI.md §6). Lister et créer : propriétaire ou admin de l'organisation (`tenant`),
 * ou administrateur de plateforme pour les comptes plateforme (`plateforme`). Le secret n'est rendu qu'à la création.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { RateLimiter } from '@/lib/auth/rate-limit';
import { creerCompte, listerComptes } from '@/lib/mcp/comptes-service';
import { gardeOrganisation, gardePlateforme, gardeSession } from '@/lib/mcp/comptes-service-http';
import { OauthErreur } from '@/lib/mcp/oauth';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const debit = new RateLimiter({ capacity: 20, windowMs: 60 * 60_000, name: 'comptes-service' });
const uuid = z.string().uuid();

const CORPS = z.object({
  tenant_id: uuid.optional(),
  plateforme: z.boolean().optional(),
  nom: z.string().min(1).max(200),
  scopes: z.array(z.string().max(120)).max(50),
});

const reponse = (corps: unknown, status = 200) => NextResponse.json(corps, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: NextRequest) {
  const base = await gardeSession(request, false);
  if (!base.ok) return base.response;
  const plateforme = request.nextUrl.searchParams.get('plateforme') === '1';
  if (plateforme) {
    const g = gardePlateforme(base);
    if (!g.ok) return g.response;
    return reponse({ comptes: await listerComptes(prisma, null) });
  }
  const tenant = uuid.safeParse(request.nextUrl.searchParams.get('tenant'));
  if (!tenant.success) return reponse({ error: 'tenant_requis' }, 400);
  const g = await gardeOrganisation(base, tenant.data);
  if (!g.ok) return g.response;
  return reponse({ comptes: await listerComptes(prisma, tenant.data) });
}

export async function POST(request: NextRequest) {
  const base = await gardeSession(request, true);
  if (!base.ok) return base.response;
  if (!(await debit.enforce(base.userId)).ok) return reponse({ error: 'trop_de_gestes' }, 429);
  const corps = CORPS.safeParse(await request.json().catch(() => null));
  if (!corps.success) return reponse({ error: 'corps_invalide' }, 400);
  const d = corps.data;
  let tenantId: string | null;
  if (d.plateforme === true) {
    const g = gardePlateforme(base);
    if (!g.ok) return g.response;
    tenantId = null;
  } else {
    if (!d.tenant_id) return reponse({ error: 'tenant_id_requis' }, 400);
    const g = await gardeOrganisation(base, d.tenant_id);
    if (!g.ok) return g.response;
    tenantId = d.tenant_id;
  }
  try {
    const cree = await creerCompte(prisma, { tenantId, nom: d.nom, scopes: d.scopes, creePar: base.moi });
    return reponse(cree, 201);
  } catch (err) {
    if (err instanceof OauthErreur) return reponse({ error: err.code, error_description: err.description }, err.status);
    throw err;
  }
}
