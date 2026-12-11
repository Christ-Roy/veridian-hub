/**
 * Entrée des routes `/api/oidc/interne/*` : corps brut lu une fois, signature vérifiée AVANT toute lecture de compte, puis le schéma.
 * Le refus est le même pour toute signature fausse, absente ou périmée (401 `unauthorized`) : il ne dit rien du compte ni de la raison,
 * qui va au journal seulement (`[oidc][refus]`).
 */
import { NextResponse } from 'next/server';
import type { z } from 'zod';

import { verifier } from './signature';

const TAILLE_MAX = 4_096;

export const pasDeCache = { 'Cache-Control': 'no-store' } as const;

export async function lireSigne<T extends z.ZodType>(request: Request, schema: T, route: string): Promise<{ ok: true; corps: z.infer<T> } | { ok: false; reponse: NextResponse }> {
  const brut = await request.text().catch(() => '');
  const raison = brut.length > TAILLE_MAX ? 'taille' : verifier(request.headers, brut);
  if (raison) {
    console.warn(JSON.stringify({ tag: '[oidc][refus]', level: 'warn', route, raison, ts: new Date().toISOString() }));
    return { ok: false, reponse: NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: pasDeCache }) };
  }
  let json: unknown = null;
  try {
    json = JSON.parse(brut);
  } catch {
    /* corps illisible : refusé par le schéma */
  }
  const r = schema.safeParse(json);
  if (!r.success) return { ok: false, reponse: NextResponse.json({ error: 'invalid' }, { status: 400, headers: pasDeCache }) };
  return { ok: true, corps: r.data };
}

/** Une panne (base, clé) n'est jamais un verdict : 503, et `hub-oidc` refuse. */
export function panne(route: string, err: unknown): NextResponse {
  console.error(JSON.stringify({ tag: '[oidc][panne]', level: 'error', route, error: err instanceof Error ? err.message.slice(0, 160) : 'erreur', ts: new Date().toISOString() }));
  return NextResponse.json({ error: 'indisponible' }, { status: 503, headers: pasDeCache });
}
