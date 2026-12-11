/**
 * Identité que le Hub présente aux MCP des apps : un JWT ES256 de 5 min, `aud` = l'URL MCP de
 * l'app, `sub` = hub_user_id. Les apps le vérifient par la clé publique (/.well-known/jwks.json) :
 * aucun secret partagé, aucune configuration au Hub par app (docs/CONTRAT-MCP.md).
 */
import { randomUUID } from 'node:crypto';

import { SignJWT, importJWK, type JWK } from 'jose';

import { DOWNSTREAM_TTL_S, hubIssuer } from './config';

type Cle = { privee: CryptoKey | Uint8Array; publique: JWK; kid: string };
let cache: { brut: string; cle: Cle } | null = null;

/**
 * Clé de signature, depuis MCP_SIGNING_JWK : JWK privée EC P-256 avec `kid`, en JSON ou en base64
 * (forme rendue par le job : le fichier d'environnement de Nomad n'accepte pas de guillemets nus).
 * Null si absente.
 */
export async function cleSignature(env: NodeJS.ProcessEnv = process.env): Promise<Cle | null> {
  const brut = env.MCP_SIGNING_JWK;
  if (!brut) return null;
  if (cache?.brut === brut) return cache.cle;
  const texte = brut.trim().startsWith('{') ? brut : Buffer.from(brut, 'base64').toString('utf8');
  const jwk = JSON.parse(texte) as JWK;
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !jwk.d || !jwk.kid) throw new Error('MCP_SIGNING_JWK : JWK EC P-256 privée avec kid attendue');
  const privee = await importJWK(jwk, 'ES256');
  const { d: _d, ...publique } = jwk;
  const cle = { privee, publique: { ...publique, alg: 'ES256', use: 'sig' }, kid: jwk.kid };
  cache = { brut, cle };
  return cle;
}

/** L'audience de la passerelle des programmes (programme/passerelle.mjs). */
export const AUDIENCE_PROGRAMME = 'hub-programme';

/** Jeton d'ouverture d'un programme : 30 s, usage unique (jti), sans identité d'utilisateur (la passerelle n'en a pas besoin). */
/**
 * Jeton du coffre clients (VER-284) : ES256, `aud` = coffre, durée courte fixée par l'appelant (5 min au plus, le Worker
 * refuse au-delà). Signé ici, avec les autres jetons du Hub : une seule source de signature.
 */
export async function signerJetonCoffre(c: { sub: string; claims: Record<string, unknown>; emisS: number; ttlS: number }, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const cle = await cleSignature(env);
  if (!cle) throw new Error('MCP_SIGNING_JWK absente');
  return new SignJWT(c.claims)
    .setProtectedHeader({ alg: 'ES256', kid: cle.kid, typ: 'JWT' })
    .setIssuer(hubIssuer(env))
    .setAudience('coffre')
    .setSubject(c.sub)
    .setIssuedAt(c.emisS)
    .setExpirationTime(c.emisS + c.ttlS)
    .setJti(randomUUID())
    .sign(cle.privee);
}

export async function signerPourProgramme(programme: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const cle = await cleSignature(env);
  if (!cle) throw new Error('MCP_SIGNING_JWK absente');
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: cle.kid, typ: 'JWT' })
    .setIssuer(hubIssuer(env))
    .setAudience(AUDIENCE_PROGRAMME)
    .setSubject(programme)
    .setIssuedAt()
    .setExpirationTime('30s')
    .setJti(randomUUID())
    .sign(cle.privee);
}

/**
 * Jeton d'action d'une app au nom d'un utilisateur (VER-245 b.2) : `act` dit qui agit, `tenant_id` et `jti` toujours présents, portées
 * étroites, jamais `veridian`. 120 s, usage unique chez la cible.
 */
export async function signerAction(
  c: { audience: string; hubUserId: string; email?: string; tenantId: string; app: string; scope: string; jti: string; ttlS: number },
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const cle = await cleSignature(env);
  if (!cle) throw new Error('MCP_SIGNING_JWK absente');
  // Sans `email` (événement : le sujet est `integration:<tenant>`, pas une personne) : ni adresse ni preuve d'adresse dans le jeton.
  return new SignJWT({ ...(c.email ? { email: c.email, email_verified: true } : {}), scope: c.scope, tenant_id: c.tenantId, client_id: `app:${c.app}`, act: { sub: `app:${c.app}` } })
    .setProtectedHeader({ alg: 'ES256', kid: cle.kid, typ: 'JWT' })
    .setIssuer(hubIssuer(env))
    .setAudience(c.audience)
    .setSubject(c.hubUserId)
    .setIssuedAt()
    .setExpirationTime(`${c.ttlS}s`)
    .setJti(c.jti)
    .sign(cle.privee);
}

/**
 * Identité d'un compte de service présentée aux apps par la porte (docs/CONTRAT-CLI.md §4) : `sub` = id du compte, sujet `service`,
 * jamais d'email. `veridian_org` seulement pour un compte d'organisation. 5 min, comme le jeton des personnes.
 */
export async function signerPourServiceApp(
  c: { audience: string; compteId: string; tenantId: string | null; clientId: string; scope: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const cle = await cleSignature(env);
  if (!cle) throw new Error('MCP_SIGNING_JWK absente : la porte ne peut pas présenter l\'identité aux apps');
  const claims = {
    scope: c.scope,
    client_id: c.clientId,
    veridian_sujet: 'service',
    veridian_compte: c.compteId,
    ...(c.tenantId ? { veridian_org: c.tenantId } : {}),
  };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: cle.kid, typ: 'JWT' })
    .setIssuer(hubIssuer(env))
    .setAudience(c.audience)
    .setSubject(c.compteId)
    .setIssuedAt()
    .setExpirationTime(`${DOWNSTREAM_TTL_S}s`)
    .setJti(randomUUID())
    .sign(cle.privee);
}

export async function signerJetonEchange(
  c: {
    audience: string;
    sujet: string;
    personne: { email: string; orgs: string[]; role?: 'admin_plateforme' } | null;
    service: { compteId: string; tenantId: string | null } | null;
    clientId: string;
    scope: string;
    ttlS: number;
    /** Organisation visée (coffre, VER-284) : `veridian_org`. Un compte de service la porte déjà par son espace. */
    organisation?: string;
  },
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const cle = await cleSignature(env);
  if (!cle) throw new Error('MCP_SIGNING_JWK absente');
  const claims: Record<string, unknown> = { scope: c.scope, client_id: c.clientId };
  if (c.organisation) claims.veridian_org = c.organisation;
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

export async function jwksPublic(env: NodeJS.ProcessEnv = process.env): Promise<{ keys: JWK[] }> {
  const cle = await cleSignature(env);
  return { keys: cle ? [cle.publique] : [] };
}

export async function signerPourApp(
  c: { audience: string; hubUserId: string; email: string; clientId: string; clientName?: string; scope: string; tenantId?: string; orgRole?: string; tour?: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  const cle = await cleSignature(env);
  if (!cle) throw new Error('MCP_SIGNING_JWK absente : la porte ne peut pas présenter l\'identité aux apps');
  // tenant_id : l'espace Hub choisi, seulement si l'appartenance a été vérifiée par la porte.
  // client_name : le nom déclaré par le client IA, pour qu'une app affiche « Claude connecté ».
  const claims = {
    email: c.email,
    email_verified: true,
    scope: c.scope,
    client_id: c.clientId,
    ...(c.clientName ? { client_name: c.clientName } : {}),
    ...(c.tenantId ? { tenant_id: c.tenantId } : {}),
    // Information : le rôle dans l'organisation choisie (CONTRAT-HUB §5.22). Les droits restent ceux du rôle natif de l'app.
    ...(c.tenantId && c.orgRole ? { org_role: c.orgRole } : {}),
    // L'appel naît d'une question de l'utilisateur (atelier) : l'app peut y ouvrir son tour d'écriture (Builder, 30/11).
    ...(c.tour ? { initiative: 'utilisateur', tour: c.tour } : {}),
  };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'ES256', kid: cle.kid, typ: 'JWT' })
    .setIssuer(hubIssuer(env))
    .setAudience(c.audience)
    .setSubject(c.hubUserId)
    .setIssuedAt()
    .setExpirationTime(`${DOWNSTREAM_TTL_S}s`)
    .setJti(randomUUID())
    .sign(cle.privee);
}
