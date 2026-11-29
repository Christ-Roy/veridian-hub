/**
 * POST /api/oidc/interne/compte (docs/OIDC-FOURNISSEUR.md, contrat interne figé). `findAccount` de `hub-oidc` hors navigateur (jeton
 * rafraîchi, userinfo) : `{"hub_user_id": "…"}`. Mêmes champs que la session, sans elle (`auth_time` nul, pas d'`amr`). Signée, sinon 401.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { prisma } from '@/lib/prisma';
import { lireSigne, panne, pasDeCache } from '@/lib/oidc/requete';
import { verdictDeCompte } from '@/lib/oidc/verdict';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({ hub_user_id: z.string().min(1).max(64) }).strict();

export async function POST(request: Request) {
  const e = await lireSigne(request, Corps, 'compte');
  if (!e.ok) return e.reponse;
  try {
    return NextResponse.json(await verdictDeCompte(prisma, e.corps.hub_user_id), { headers: pasDeCache });
  } catch (err) {
    return panne('compte', err);
  }
}
