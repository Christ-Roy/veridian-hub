/**
 * POST /api/delegation/poignees { id_token } : les poignées de délégation (VER-246) d'une personne qui vient d'entrer dans l'app par
 * l'OIDC du Hub (VER-275). Le rebond les portait dans le corps de issue-magic-link ; l'OIDC ne les met PAS dans l'id_token (un id_token
 * revient par le navigateur, `id_token_hint` à la déconnexion : une poignée est un secret au porteur).
 *
 * Gardes : appel signé par l'app (`verifierAppel` : HMAC sur ts.nonce.corps, nonce à usage unique) ; id_token frais (≤ 10 min) émis par
 * `<hub>/oidc` à un client OIDC ACTIF de CETTE app ; poignées émises seulement sur les organisations que la session ouvre
 * (`veridian_orgs`), les fermées exclues comme au rebond. Réponse no-store, jamais journalisée.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { verifierAppel } from '@/lib/delegation/jeton';
import { emettrePoignees } from '@/lib/delegation/poignee';
import { verifierIdToken } from '@/lib/oidc/preuve-id-token';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({ id_token: z.string().min(20).max(8_000) }).strict();
const rendre = (corps: object, status = 200) => NextResponse.json(corps, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(request: NextRequest) {
  const brut = await request.text();
  if (brut.length > 10_000) return rendre({ error: 'too_large' }, 413);
  const a = await verifierAppel(prisma, request.headers, brut);
  if ('error' in a) return rendre({ error: a.error }, a.statut);
  let json: unknown = null;
  try {
    json = JSON.parse(brut);
  } catch {
    /* refusé juste après */
  }
  const c = Corps.safeParse(json);
  if (!c.success) return rendre({ error: 'invalid_request' }, 400);

  const clients = await prisma.oidcClient.findMany({ where: { app: a.app, actif: true }, select: { clientId: true } });
  if (clients.length === 0) return rendre({ error: 'app_sans_client_oidc' }, 403);
  const preuve = await verifierIdToken(c.data.id_token, clients.map((x) => x.clientId));
  if ('refus' in preuve) {
    console.warn(JSON.stringify({ tag: '[delegation][poignees][refus]', app: a.app, raison: preuve.refus }));
    return rendre({ error: preuve.refus }, 401);
  }
  // Seulement les organisations que la session ouvre : aucune poignée n'est créée, même en base, pour une organisation fermée.
  const delegations = await emettrePoignees(prisma, { hubUserId: preuve.hubUserId, app: a.app, seulement: preuve.orgs }).catch(() => []);
  return rendre({ delegations });
}
