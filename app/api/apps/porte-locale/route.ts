/**
 * POST /api/apps/porte-locale { email } : la porte locale de cette adresse est-elle fermée ? (CONTRAT-HUB §6bis.8.0.1)
 * Appel signé de l'app (en-têtes `x-veridian-app`, `-timestamp`, `-nonce`, `-hub-signature` : HMAC du secret de l'app sur `ts.nonce.corps`,
 * nonce à usage unique, comme les événements). Réponse : `{ fermee, raison }`. L'app qui reçoit `fermee: true` répond à la demande locale
 * `403 {"error":"connexion_par_le_hub"}` sans rien envoyer. Toute autre réponse que 200 : l'app refuse la connexion locale (fermé par défaut).
 * Rien n'est journalisé de l'adresse. Plafond : 120 appels par minute et par app.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { porteLocale } from '@/lib/apps/porte-locale';
import { deborde, verifierAppel } from '@/lib/delegation/jeton';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const APPS_PORTE = ['analytics', 'notifuse', 'academy'] as const;
const Corps = z.object({ email: z.string().trim().email().max(254) }).strict();
const PAR_MINUTE = 120;
const sansCache = { 'Cache-Control': 'no-store' };

export async function POST(request: NextRequest) {
  const brut = await request.text();
  if (Buffer.byteLength(brut) > 2_000) return NextResponse.json({ error: 'too_large' }, { status: 413, headers: sansCache });
  const now = Date.now();
  const v = await verifierAppel(prisma, request.headers, brut, now, APPS_PORTE);
  if ('statut' in v) return NextResponse.json({ error: v.error }, { status: v.statut, headers: sansCache });
  if (await deborde(`porte-locale:${v.app}`, now, PAR_MINUTE)) return NextResponse.json({ error: 'rate_limited' }, { status: 429, headers: { ...sansCache, 'Retry-After': '60' } });
  let json: unknown = null;
  try {
    json = JSON.parse(brut);
  } catch {
    return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers: sansCache });
  }
  const c = Corps.safeParse(json);
  if (!c.success) return NextResponse.json({ error: 'invalid_request' }, { status: 400, headers: sansCache });
  try {
    const r = await porteLocale(prisma, c.data.email);
    console.log(JSON.stringify({ tag: '[porte-locale]', app: v.app, fermee: r.fermee, raison: r.raison }));
    return NextResponse.json(r, { headers: sansCache });
  } catch {
    // Fermé par défaut : l'app refuse la connexion locale sur tout ce qui n'est pas un 200.
    return NextResponse.json({ error: 'lecture_impossible' }, { status: 503, headers: sansCache });
  }
}
