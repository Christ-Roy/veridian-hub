/** Device flow (RFC 8628) : la CLI demande un code d'appareil et un code utilisateur. Public, limité par IP. */
import { NextResponse, type NextRequest } from 'next/server';

import { extractClientIp, mcpTokenLimiter } from '@/lib/auth/rate-limit';
import { CORS } from '@/lib/mcp/config';
import { demanderAppareil } from '@/lib/mcp/device';
import { lireParams, preflight, reponseErreur } from '@/lib/mcp/http';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const rate = await mcpTokenLimiter.enforce(extractClientIp(request.headers));
  if (!rate.ok) return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { ...CORS, 'Retry-After': String(rate.retryAfterSeconds) } });
  try {
    const p = await lireParams(request);
    return NextResponse.json(await demanderAppareil(prisma, p), { status: 200, headers: { ...CORS, 'Cache-Control': 'no-store' } });
  } catch (err) {
    return reponseErreur(err);
  }
}

export const OPTIONS = preflight;
