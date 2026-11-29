/**
 * Clients OIDC du Hub (docs/OIDC-FOURNISSEUR.md, « Clients »). Admin seulement, aucune inscription dynamique. CLI : `hub oidc-client`.
 *   GET    : liste, jamais le secret (ni chiffré ni clair)
 *   POST   : { app, redirect_uris, post_logout_redirect_uris?, backchannel_logout_uri? } → création ; le secret est rendu CETTE fois seulement
 *   PATCH  : { client_id, action: 'desactiver' | 'activer' | 'tourner' } ; `tourner` rend le secret neuf, une fois, et l'ancien ne vaut plus
 * Le secret ne va ni au journal d'audit ni dans un log. Validation : lib/oidc/clients.ts.
 */
import { NextRequest, NextResponse } from 'next/server';

import { resolveActor } from '@/lib/admin/audit-log';
import { authenticateAdmin } from '@/lib/admin/authenticate';
import { prisma } from '@/lib/prisma';
import { CHAMPS_VUE, CreationClient, GesteClient, rendreClient } from '@/lib/oidc/clients';
import { chiffrerSecret, genererClientId, genererSecret } from '@/lib/oidc/secrets-clients';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const pasDeCache = { 'Cache-Control': 'no-store' } as const;

async function auditer(request: NextRequest, sessionEmail: string | null, action: string, clientId: string, payload: Record<string, unknown> = {}) {
  await prisma.auditLog
    .create({ data: { action: `admin.oidc_client.${action}`, actor: resolveActor(request.headers, sessionEmail), targetType: 'oidc_client', targetId: clientId, payload: payload as never } })
    .catch((err: unknown) => console.error('[oidc-clients] audit', err instanceof Error ? err.message.slice(0, 160) : 'erreur'));
}

export async function GET(request: NextRequest) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return garde.response;
  const clients = await prisma.oidcClient.findMany({ select: CHAMPS_VUE, orderBy: { createdAt: 'asc' } });
  return NextResponse.json({ clients: clients.map(rendreClient) }, { headers: pasDeCache });
}

export async function POST(request: NextRequest) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return garde.response;
  const r = CreationClient.safeParse(await request.json().catch(() => null));
  if (!r.success) return NextResponse.json({ error: 'invalid', details: r.error.issues.map((i) => ({ path: i.path, message: i.message })) }, { status: 400 });
  const d = r.data;
  const secret = genererSecret();
  const c = await prisma.oidcClient.create({
    data: {
      clientId: genererClientId(d.app),
      secretChiffre: chiffrerSecret(secret),
      app: d.app,
      redirectUris: d.redirect_uris,
      postLogoutRedirectUris: d.post_logout_redirect_uris,
      backchannelLogoutUri: d.backchannel_logout_uri ?? null,
    },
    select: CHAMPS_VUE,
  });
  await auditer(request, garde.sessionEmail, 'cree', c.clientId, { app: c.app, redirect_uris: c.redirectUris, backchannel: Boolean(c.backchannelLogoutUri) });
  // Seule méthode offerte par hub-oidc : client_secret_basic (better-auth : `authentication: "basic"`, son défaut est post).
  return NextResponse.json({ client: rendreClient(c), client_secret: secret, token_endpoint_auth_method: 'client_secret_basic', avis: 'Secret montré une seule fois : rangez-le maintenant.' }, { status: 201, headers: pasDeCache });
}

export async function PATCH(request: NextRequest) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return garde.response;
  const r = GesteClient.safeParse(await request.json().catch(() => null));
  if (!r.success) return NextResponse.json({ error: 'invalid' }, { status: 400 });
  const { client_id, action } = r.data;
  const existe = await prisma.oidcClient.findUnique({ where: { clientId: client_id }, select: { clientId: true } });
  if (!existe) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  if (action === 'tourner') {
    const secret = genererSecret();
    const c = await prisma.oidcClient.update({ where: { clientId: client_id }, data: { secretChiffre: chiffrerSecret(secret), secretTourneLe: new Date() }, select: CHAMPS_VUE });
    await auditer(request, garde.sessionEmail, 'secret_tourne', client_id);
    return NextResponse.json({ client: rendreClient(c), client_secret: secret, avis: "Secret montré une seule fois. L'ancien ne vaut plus." }, { headers: pasDeCache });
  }
  const c = await prisma.oidcClient.update({ where: { clientId: client_id }, data: { actif: action === 'activer' }, select: CHAMPS_VUE });
  await auditer(request, garde.sessionEmail, action === 'activer' ? 'active' : 'desactive', client_id);
  return NextResponse.json({ client: rendreClient(c) }, { headers: pasDeCache });
}

/** DELETE ?client_id= : retire un client (client jetable de la batterie, cas 62). Ses jetons expirent seuls, il ne s'en émet plus. */
export async function DELETE(request: NextRequest) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return garde.response;
  const id = request.nextUrl.searchParams.get('client_id') ?? '';
  if (!id || id.length > 100) return NextResponse.json({ error: 'invalid' }, { status: 400 });
  const n = await prisma.oidcClient.deleteMany({ where: { clientId: id } });
  if (n.count) await auditer(request, garde.sessionEmail, 'retire', id);
  return NextResponse.json({ retires: n.count }, { headers: pasDeCache });
}
