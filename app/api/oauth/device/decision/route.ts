/**
 * Décision de la personne sur /oauth/device. Mêmes gardes que /api/oauth/authorize : origine, session Hub, pas d'emprunt, pas de session
 * fédérée, adresse prouvée. Les organisations prouvées sont figées avec la décision, comme pour le code + PKCE.
 */
import { NextResponse, type NextRequest } from 'next/server';

import { auth } from '@/auth';
import { isEmailProvenForSession } from '@/lib/auth/email-proof';
import { getCurrentUser } from '@/lib/auth/get-user';
import { connecteursOuverts } from '@/lib/connecteurs/registre';
import { orgsProuvees, preuveDeSession } from '@/lib/federation/obligation';
import { hubIssuer } from '@/lib/mcp/config';
import { extractClientIp } from '@/lib/auth/rate-limit';
import { decider } from '@/lib/mcp/device';
import { attenteDecision } from '@/lib/mcp/device-limites';
import { lireParams } from '@/lib/mcp/http';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const page = (q: string) => NextResponse.redirect(new URL(`/oauth/device${q}`, hubIssuer()), 303);

export async function POST(request: NextRequest) {
  if (request.headers.get('origin') !== hubIssuer()) return NextResponse.json({ error: 'origine refusée' }, { status: 403 });
  const user = await getCurrentUser();
  if (!user?.supabaseUserId) return page('?erreur=connexion');
  const session = await auth();
  if (session?.user?.impersonated === true || session?.user?.federe === true) return NextResponse.json({ error: 'session_refusee' }, { status: 403 });
  if (!(await isEmailProvenForSession(user.id))) return page('?erreur=adresse_non_prouvee');

  // Chaque saisie compte (40 bits de code) : par personne et par IP, avant de lire le code.
  const attente = await attenteDecision({ hubUserId: user.supabaseUserId, ip: extractClientIp(request.headers) });
  if (attente !== null) return page(`?erreur=trop_de_tentatives&attente=${attente}`);

  const p = await lireParams(request);
  const autoriser = p.decision === 'autoriser';
  const r = await decider(prisma, {
    userCode: p.user_code ?? '',
    hubUserId: user.supabaseUserId,
    orgs: await orgsProuvees(prisma, preuveDeSession(session)),
    services: autoriser && connecteursOuverts(user.supabaseUserId) && p.services === '1',
    autoriser,
  });
  if (!r.ok) return page(`?erreur=${r.erreur}`);
  await prisma.auditLog
    .create({ data: { action: 'mcp.oauth.device', actor: `user:${user.supabaseUserId}`, targetType: 'oauth_client', targetId: 'veridian-cli', payload: { decision: autoriser ? 'autorise' : 'refuse' } } })
    .catch(() => {});
  return page(autoriser ? '?fait=autorise' : '?fait=refuse');
}
