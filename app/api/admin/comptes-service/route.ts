/**
 * Comptes de service PLATEFORME par l'administration (VER-283, docs/CONTRAT-CLI.md §6.2 et §6.4) : un agent du bastion n'a pas de
 * session web, il passe par le gardien unique (`authenticateAdmin`, secret d'administration), comme toute la CLI `hub`. Parente,
 * 12/12 : identité machine des agents (« opérateur bastion »), au lieu de recréer l'emprunt par script.
 * Lister (sans secret) et créer. Le secret n'est rendu qu'à la création, une fois ; la CLI le range dans le coffre sans l'afficher.
 * Chaque création, révocation et émission de jeton laisse une ligne d'audit (`lib/mcp/comptes-service.ts`).
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { resolveActor } from '@/lib/admin/audit-log';
import { authenticateAdmin } from '@/lib/admin/authenticate';
import { creerCompte, listerComptes } from '@/lib/mcp/comptes-service';
import { OauthErreur } from '@/lib/mcp/oauth';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const CORPS = z.object({ nom: z.string().min(1).max(200), scopes: z.array(z.string().max(120)).min(1).max(50) }).strict();
const reponse = (corps: unknown, status = 200) => NextResponse.json(corps, { status, headers: { 'Cache-Control': 'no-store' } });

export async function GET(request: NextRequest) {
  const auth = await authenticateAdmin(request);
  if (!auth.ok) return auth.response;
  return reponse({ comptes: await listerComptes(prisma, null) });
}

export async function POST(request: NextRequest) {
  const auth = await authenticateAdmin(request);
  if (!auth.ok) return auth.response;
  const corps = CORPS.safeParse(await request.json().catch(() => null));
  if (!corps.success) return reponse({ error: 'corps_invalide' }, 400);
  try {
    const acteur = resolveActor(request.headers, auth.sessionEmail);
    const cree = await creerCompte(prisma, { tenantId: null, nom: corps.data.nom, scopes: corps.data.scopes, creePar: acteur });
    return reponse(cree, 201);
  } catch (err) {
    if (err instanceof OauthErreur) return reponse({ error: err.code, error_description: err.description }, err.status);
    throw err;
  }
}
