/**
 * Jeton d'app par échange (RFC 8693, docs/CONTRAT-CLI.md §3 à §5). Le sujet : une personne (`mcpt_`) ou un compte de service (`mcps_`).
 * Le JWT est signé par la clé de la porte (`cleSignature`, lib/mcp/identite.ts) : pas de seconde clé. `aud` = la clé de l'app.
 */
import { randomUUID } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import { SignJWT } from 'jose';

import { isPlatformAdminId } from '@/lib/admin/liste-admins';

import { porteesPour, verifierJetonService } from './comptes-service';
import { ECHANGE_TTL_S, hubIssuer } from './config';
import { empreinte } from './crypto';
import { cleSignature } from './identite';
import { OauthErreur, verifierAcces } from './oauth';

type Db = Pick<PrismaClient, 'oauthToken' | 'oauthClient' | 'user' | 'mcpApp' | 'oauthServiceAccount' | 'oauthServiceToken' | 'auditLog'>;

export const TYPE_JETON_ACCES = 'urn:ietf:params:oauth:token-type:access_token';
export const TYPE_JETON_JWT = 'urn:ietf:params:oauth:token-type:jwt';

/** Portées d'une personne sur une app : lecture et écriture, l'app décide ensuite selon son rôle. */
export const portesPersonne = (app: string) => `apps:lecture:${app} apps:ecriture:${app}`;

export async function signerJetonEchange(
  c: {
    audience: string;
    sujet: string;
    personne: { email: string; orgs: string[]; role?: 'admin_plateforme' } | null;
    service: { compteId: string; tenantId: string | null } | null;
    clientId: string;
    scope: string;
    ttlS: number;
  },
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const cle = await cleSignature(env);
  if (!cle) throw new Error('MCP_SIGNING_JWK absente');
  const claims: Record<string, unknown> = { scope: c.scope, client_id: c.clientId };
  if (c.personne) {
    claims.veridian_sujet = 'personne';
    claims.email = c.personne.email;
    claims.email_verified = true;
    claims.orgs = c.personne.orgs;
    if (c.personne.role) claims.veridian_role = c.personne.role;
  } else if (c.service) {
    claims.veridian_sujet = 'service';
    claims.veridian_compte = c.service.compteId;
    if (c.service.tenantId) claims.veridian_org = c.service.tenantId;
  }
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: cle.kid, typ: 'JWT' })
    .setIssuer(hubIssuer(env))
    .setAudience(c.audience)
    .setSubject(c.sujet)
    .setIssuedAt()
    .setExpirationTime(`${c.ttlS}s`)
    .setJti(randomUUID())
    .sign(cle.privee);
}

/** Échange RFC 8693 : `subject_token` (mcpt_ ou mcps_), `audience` = clé d'app. Refus net hors portées. */
export async function echangerPourApp(db: Db, p: Record<string, string | undefined>, env: NodeJS.ProcessEnv = process.env) {
  if (!p.subject_token) throw new OauthErreur('invalid_request', 'subject_token requis');
  if (p.subject_token_type !== TYPE_JETON_ACCES) throw new OauthErreur('invalid_request', 'subject_token_type = access_token seulement');
  const app = p.audience ?? p.resource;
  if (!app || !/^[a-z0-9_-]{1,64}$/.test(app)) throw new OauthErreur('invalid_target', 'audience : la clé d\'une application');
  const reg = await db.mcpApp.findUnique({ where: { appKey: app } });
  if (!reg || !reg.enabled) throw new OauthErreur('invalid_target', 'application inconnue ou coupée');

  const maintenant = Date.now();
  let ttlS: number;
  let corps: Omit<Parameters<typeof signerJetonEchange>[0], 'audience' | 'ttlS' | 'scope'>;
  let scope: string;

  if (p.subject_token.startsWith('mcps_')) {
    const svc = await verifierJetonService(db as never, p.subject_token);
    if (!svc) throw new OauthErreur('invalid_grant', 'jeton de compte de service inconnu, expiré ou révoqué');
    const portees = porteesPour(svc.scopes, app);
    if (portees.length === 0) throw new OauthErreur('invalid_scope', 'hors des portées de ce compte pour cette application');
    if (p.scope && p.scope.split(' ').some((s) => !portees.includes(s))) throw new OauthErreur('invalid_scope', 'portée hors du compte');
    scope = p.scope ? p.scope : portees.join(' ');
    ttlS = Math.min(ECHANGE_TTL_S, Math.floor((svc.expiresAt.getTime() - maintenant) / 1000));
    corps = { sujet: svc.compteId, personne: null, service: { compteId: svc.compteId, tenantId: svc.tenantId }, clientId: svc.clientId };
    await tracerEchange(db, `service:${svc.compteId}`, app, 'service', svc.compteId);
  } else {
    const qui = await verifierAcces(db as never, p.subject_token);
    if (!qui) throw new OauthErreur('invalid_grant', 'jeton inconnu, expiré ou révoqué');
    if (p.client_id && p.client_id !== qui.clientId) throw new OauthErreur('invalid_grant', 'jeton émis pour un autre client');
    const t = await db.oauthToken.findUnique({ where: { tokenHash: empreinte(p.subject_token) }, select: { expiresAt: true } });
    ttlS = Math.min(ECHANGE_TTL_S, Math.floor(((t?.expiresAt.getTime() ?? 0) - maintenant) / 1000));
    scope = portesPersonne(app);
    const role = isPlatformAdminId(qui.hubUserId) ? ('admin_plateforme' as const) : undefined;
    corps = { sujet: qui.hubUserId, personne: { email: qui.email, orgs: 'orgs' in qui.preuve ? qui.preuve.orgs : [], role }, service: null, clientId: qui.clientId };
  }
  if (ttlS <= 0) throw new OauthErreur('invalid_grant', 'jeton sujet trop proche de son expiration');
  const access = await signerJetonEchange({ ...corps, audience: app, scope, ttlS: Math.min(ttlS, ECHANGE_TTL_S) }, env);
  return { access_token: access, issued_token_type: TYPE_JETON_JWT, token_type: 'Bearer', expires_in: Math.min(ttlS, ECHANGE_TTL_S), scope };
}

async function tracerEchange(db: Pick<Db, 'auditLog'>, acteur: string, app: string, sujet: string, cible: string) {
  await db.auditLog.create({ data: { action: 'oauth.service.exchange', actor: acteur, targetType: 'oauth_service_account', targetId: cible, payload: { app, sujet } } }).catch(() => {});
}
