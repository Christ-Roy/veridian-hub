/**
 * Comptes de service PLATEFORME par l'administration (VER-283, docs/CONTRAT-CLI.md §6.2 et §6.4) : un agent du bastion n'a pas de
 * session web, il passe par le gardien unique (`authenticateAdmin`, secret d'administration), comme toute la CLI `hub`. Parente,
 * 12/12 : identité machine des agents (« opérateur bastion »), au lieu de recréer l'emprunt par script.
 * Lister (sans secret) et créer. Le secret n'est rendu qu'à la création, une fois ; la CLI le range dans le coffre sans l'afficher.
 * Chaque création, révocation et émission de jeton laisse une ligne d'audit (`lib/mcp/comptes-service.ts`).
 * `tenant_id` (13/12, preuves des apps) : un compte d'ORGANISATION, seulement pour une organisation de batterie MARQUÉE (24 h, propriétaire
 * compte de test, `lib/tenants/marque-test.ts`). Une vraie organisation crée ses comptes elle-même (§6.1) : l'administration ne se donne
 * jamais ainsi un accès aux données d'un client (403 `organisation_reelle`).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { resolveActor } from '@/lib/admin/audit-log';
import { authenticateAdmin } from '@/lib/admin/authenticate';
import { creerCompte, listerComptes, listerOrphelins } from '@/lib/mcp/comptes-service';
import { OauthErreur } from '@/lib/mcp/oauth';
import { prisma } from '@/lib/prisma';
import { isTestAccount } from '@/lib/sync/test-residue';
import { estDeTest } from '@/lib/tenants/marque-test';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CORPS = z.object({ nom: z.string().min(1).max(200), scopes: z.array(z.string().max(120)).min(1).max(50), tenant_id: z.string().uuid().optional() }).strict();
const reponse = (corps: unknown, status = 200) => NextResponse.json(corps, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: NextRequest) {
  const auth = await authenticateAdmin(request);
  if (!auth.ok) return auth.response;
  // `?orphelins=1` : aussi les comptes d'organisation dont l'organisation est morte (13/12), avec la commande pour les révoquer.
  const orphelins = request.nextUrl.searchParams.get('orphelins') === '1' ? { orphelins: await listerOrphelins(prisma) } : {};
  return reponse({ comptes: await listerComptes(prisma, null), ...orphelins });
}

export async function POST(request: NextRequest) {
  const auth = await authenticateAdmin(request);
  if (!auth.ok) return auth.response;
  const corps = CORPS.safeParse(await request.json().catch(() => null));
  if (!corps.success) return reponse({ error: 'corps_invalide' }, 400);
  let tenantId: string | null = null;
  if (corps.data.tenant_id) {
    const t = await prisma.tenant.findFirst({ where: { id: corps.data.tenant_id, deletedAt: null }, select: { id: true, userId: true, metadata: true } });
    const proprio = t ? await prisma.user.findFirst({ where: { supabaseUserId: t.userId }, select: { email: true } }) : null;
    if (!t || !estDeTest(t.metadata) || !proprio || !isTestAccount(proprio.email)) {
      return reponse({ error: 'organisation_reelle', error_description: 'seulement une organisation de batterie marquée ; une vraie organisation crée ses comptes elle-même' }, 403);
    }
    tenantId = t.id;
  }
  try {
    const acteur = resolveActor(request.headers, auth.sessionEmail);
    const cree = await creerCompte(prisma, { tenantId, nom: corps.data.nom, scopes: corps.data.scopes, creePar: acteur });
    return reponse(cree, 201);
  } catch (err) {
    if (err instanceof OauthErreur) return reponse({ error: err.code, error_description: err.description }, err.status);
    throw err;
  }
}
