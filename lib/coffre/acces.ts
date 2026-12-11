/**
 * Réponses d'erreur du coffre (VER-284). Les droits ne se décident plus ici : ils se décident à l'émission du jeton
 * (jeton-coffre.ts). Ce module ne fait que traduire une erreur en réponse HTTP, sans jamais recopier son message brut.
 */
import { NextResponse } from 'next/server';

import { CoffreIndisponible } from '@/lib/coffre/chiffre';

import { ErreurCoffre } from './service';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function erreurCoffre(err: unknown): NextResponse {
  if (err instanceof ErreurCoffre) return NextResponse.json({ error: err.raison }, { status: err.statut, headers: { 'Cache-Control': 'no-store' } });
  if (err instanceof CoffreIndisponible) return NextResponse.json({ error: 'coffre_indisponible' }, { status: 503 });
  console.error('[coffre] échec', err instanceof Error ? err.name : 'erreur');
  return NextResponse.json({ error: 'erreur_interne' }, { status: 500 });
}
