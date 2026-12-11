/**
 * Réception de l'alerte de volume du Worker coffre-clients (VER-284). POST signé (HMAC, secret partagé COFFRE_ALERTE_SECRET).
 * Sans secret posé : 503, jamais une alerte acceptée à l'aveugle.
 */
import { NextRequest, NextResponse } from 'next/server';

import { emettreAlerteCoffre, verifierAlerte } from '@/lib/coffre/alerte';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const corps = await req.text();
  if (corps.length > 4_000) return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  const v = verifierAlerte({
    corps,
    horodatage: req.headers.get('x-coffre-horodatage'),
    signature: req.headers.get('x-coffre-signature'),
    secret: process.env.COFFRE_ALERTE_SECRET ?? '',
    maintenant: Date.now(),
  });
  if (!v.ok) {
    console.error(JSON.stringify({ tag: '[coffre][alerte]', level: 'error', raison: v.raison }));
    return NextResponse.json({ error: v.raison }, { status: v.statut });
  }
  emettreAlerteCoffre(v.charge);
  return NextResponse.json({ recu: true }, { status: 202 });
}
