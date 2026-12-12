/** « Qui suis-je » de la CLI (docs/CONTRAT-CLI.md §7) : Bearer mcpt_, rend la personne et ses organisations prouvées. Sans secret. */
import { NextResponse, type NextRequest } from 'next/server';

import { CORS } from '@/lib/mcp/config';
import { preflight } from '@/lib/mcp/http';
import { verifierAcces } from '@/lib/mcp/oauth';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const entete = request.headers.get('authorization') ?? '';
  const brut = entete.startsWith('Bearer ') ? entete.slice(7).trim() : '';
  const qui = brut ? await verifierAcces(prisma, brut) : null;
  if (!qui) {
    return NextResponse.json({ error: 'invalid_token' }, { status: 401, headers: { ...CORS, 'WWW-Authenticate': 'Bearer error="invalid_token"', 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json(
    {
      hub_user_id: qui.hubUserId,
      email: qui.email,
      nom: qui.name,
      organisations: 'orgs' in qui.preuve ? qui.preuve.orgs : [],
      client: qui.clientName ?? null,
    },
    { headers: { ...CORS, 'Cache-Control': 'no-store' } },
  );
}

export const OPTIONS = preflight;
