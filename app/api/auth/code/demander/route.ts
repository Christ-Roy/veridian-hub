/**
 * POST { email } : envoie un code de connexion par mail (15/12). La réponse ne dit pas si le compte existe. Le débit par IP se lit ici,
 * le débit par adresse et l'aiguillage vers le fournisseur d'une organisation se lisent dans lib/auth/connexion-code.ts.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { demanderCodeConnexion, codesConnexionParIp } from '@/lib/auth/connexion-code';
import { ipClient } from '@/lib/auth/ip-client';
import { getHubBaseUrl } from '@/lib/mail/oauth-cookies';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.strictObject({ email: z.string().trim().max(254).email() });
const rendre = (j: unknown, status = 200) => NextResponse.json(j, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== getHubBaseUrl(request.url).origin) return rendre({ error: 'forbidden_origin' }, 403);
  const ip = ipClient(request.headers);
  const debit = await codesConnexionParIp.enforce(ip);
  if (!debit.ok) return rendre({ error: 'rate_limited' }, 429);
  const c = Corps.safeParse(await request.json().catch(() => null));
  if (!c.success) return rendre({ error: 'invalid_email' }, 400);
  try {
    const r = await demanderCodeConnexion(prisma, c.data.email);
    if (r.etat === 'trop') return rendre({ error: 'rate_limited' }, 429);
    if (r.etat === 'fournisseur') return rendre({ ok: true, methode: 'fournisseur', vers: r.vers });
    return rendre({ ok: true, methode: 'code' });
  } catch (err) {
    console.error('[connexion-code] demande', err instanceof Error ? err.message.slice(0, 160) : 'erreur');
    return rendre({ error: 'envoi_impossible' }, 503);
  }
}
