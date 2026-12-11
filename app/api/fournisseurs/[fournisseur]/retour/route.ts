/**
 * GET /api/fournisseurs/[fournisseur]/retour : le fournisseur rappelle le Hub après le consentement (code ou refus). Le Hub échange le code, garde le
 * refresh token chiffré pour l'espace, puis renvoie la personne à l'app d'origine avec `fournisseur` et `statut` (ok, refus, echec). Aucun jeton dans l'URL.
 */
import { NextRequest, NextResponse } from 'next/server';

import { ErreurFournisseur, terminer } from '@/lib/fournisseurs/connexion';
import { fournisseur } from '@/lib/fournisseurs/registre';
import { getHubBaseUrl } from '@/lib/mail/oauth-cookies';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const texte = (corps: string, statut: number) => new NextResponse(corps, { status: statut, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });

export async function GET(request: NextRequest, { params }: { params: Promise<{ fournisseur: string }> }) {
  const { fournisseur: cle } = await params;
  const f = fournisseur(cle);
  if (!f) return texte('Fournisseur inconnu.', 404);
  try {
    const r = await terminer({ f, query: new URL(request.url).searchParams, db: prisma, base: getHubBaseUrl(request.url) });
    const dest = new URL(r.retour);
    dest.searchParams.set('fournisseur', f.cle);
    dest.searchParams.set('statut', r.statut === 'connecte' ? 'ok' : r.statut === 'refus' ? 'refus' : 'echec');
    return NextResponse.redirect(dest, 303);
  } catch (err) {
    if (err instanceof ErreurFournisseur && err.raison === 'etat_invalide') {
      return texte('Lien de connexion expiré ou invalide. Relancez la connexion depuis votre application.', 400);
    }
    console.error(JSON.stringify({ tag: '[fournisseur]', level: 'error', fournisseur: f.cle, msg: err instanceof Error ? err.message.slice(0, 120) : 'erreur' }));
    return texte('La connexion n\'a pas pu aboutir. Réessayez depuis votre application.', 502);
  }
}
