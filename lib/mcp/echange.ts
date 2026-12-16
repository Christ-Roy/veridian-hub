/**
 * Jeton d'app par échange (RFC 8693, docs/CONTRAT-CLI.md §3 à §5). Le sujet : une personne (`mcpt_`) ou un compte de service (`mcps_`).
 * Le JWT est signé par la clé de la porte (`cleSignature`, lib/mcp/identite.ts) : pas de seconde clé. `aud` = la clé de l'app.
 */
import type { PrismaClient } from '@prisma/client';

import { isPlatformAdminId } from '@/lib/admin/liste-admins';
import { roleAuHub } from '@/lib/delegation/interrupteur';
import { fermees } from '@/lib/federation/obligation';
import { appAccessible, organisationsOuvrant } from '@/lib/tenant-apps/acces';

import { appDePortee, verifierJetonService } from './comptes-service';
import { CLE_REGISTRE, ECHANGE_TTL_S, hubIssuer } from './config';
import { empreinte } from './crypto';
import { cleSignature, signerJetonEchange } from './identite';
import { OauthErreur, verifierAcces } from './oauth';

type Db = Pick<PrismaClient, 'oauthToken' | 'oauthClient' | 'user' | 'mcpApp' | 'oauthServiceAccount' | 'oauthServiceToken' | 'auditLog' | 'tenant' | 'tenantMember'>;

export { CLE_REGISTRE };

export const TYPE_JETON_ACCES = 'urn:ietf:params:oauth:token-type:access_token';
export const TYPE_JETON_JWT = 'urn:ietf:params:oauth:token-type:jwt';

/** Portées d'une personne sur une app : lecture et écriture, l'app décide ensuite selon son rôle. */
export const portesPersonne = (app: string) => `apps:lecture:${app} apps:ecriture:${app}`;

/** Échange RFC 8693 : `subject_token` (mcpt_ ou mcps_), `audience` = clé d'app. Refus net hors portées. */
export async function echangerPourApp(db: Db, p: Record<string, string | undefined>, env: NodeJS.ProcessEnv = process.env) {
  if (!p.subject_token) throw new OauthErreur('invalid_request', 'subject_token requis');
  if (p.subject_token_type !== TYPE_JETON_ACCES) throw new OauthErreur('invalid_request', 'subject_token_type = access_token seulement');
  const app = p.audience ?? p.resource;
  if (!app || !/^[a-z0-9_-]{1,64}$/.test(app)) throw new OauthErreur('invalid_target', 'audience : la clé d\'une application');
  // L'audience `coffre` n'est PAS une app du registre : elle a son cas explicite (VER-284, workers/coffre-clients).
  if (app === AUDIENCE_COFFRE) return echangerPourCoffre(db, p, env);
  // L'audience suit le contrat (docs/CONTRAT-CLI.md §2 : `crm`) ; le registre connaît le CRM sous `twenty` (11/12 : `veridian
  // jeton crm` répondait « application inconnue »). Le jeton garde `aud: crm`.
  const reg = await db.mcpApp.findUnique({ where: { appKey: CLE_REGISTRE[app] ?? app } });
  if (!reg || !reg.enabled) throw new OauthErreur('invalid_target', 'application inconnue ou coupée');

  const maintenant = Date.now();
  let ttlS: number;
  let corps: Omit<Parameters<typeof signerJetonEchange>[0], 'audience' | 'ttlS' | 'scope'>;
  let scope: string;

  if (p.subject_token.startsWith('mcps_')) {
    const svc = await verifierJetonService(db as never, p.subject_token);
    if (!svc) throw new OauthErreur('invalid_grant', 'jeton de compte de service inconnu, expiré ou révoqué');
    // Une portée nomme l'app par son audience (`apps:ecriture:crm`) ou par sa clé du registre (`apps:ecriture:twenty`) : les deux valent.
    const portees = svc.scopes.filter((s) => [app, reg.appKey].includes(appDePortee(s) ?? ''));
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
    // Règle « action » (lib/tenant-apps/acces.ts), la même que la porte MCP (lib/mcp/catalogue.ts) : une organisation VIVANTE de
    // la personne ouvre cette app, hors celles que la connexion obligatoire ferme pour sa preuve. Pas seulement les organisations
    // prouvées par un fournisseur fédéré : un client sans SSO d'organisation n'en a aucune et serait refusé partout.
    const closes = (await fermees(db as never, qui.hubUserId, qui.preuve)).map((f) => f.tenantId);
    // La règle connaît l'app par sa clé du REGISTRE (`twenty`), jamais par l'audience du contrat (`crm`) : avant le 13/12, `veridian
    // jeton crm` d'une personne était refusé ici.
    // Organisation visée (`veridian_org`, 13/12) : facultative ; donnée, CETTE organisation doit être vivante, compter la personne et
    // ouvrir l'app (même règle, bornée par tenantId). Elle est signée dans le jeton ; côté app, l'en-tête standard `X-Veridian-Org`
    // la désigne, et l'app revérifie l'appartenance (docs/CONTRAT-CLI.md §7.4).
    let org = p.veridian_org;
    if (org !== undefined && !UUID.test(org)) throw new OauthErreur('invalid_target', 'veridian_org : l\'identifiant d\'une organisation du Hub');
    // 16/12 (Builder) : sans --org, une personne dont UNE seule organisation ouvre l'app la reçoit signée ; plusieurs : rien n'est
    // choisi à sa place (l'app demande --org).
    if (org === undefined) {
      const seules = await organisationsOuvrant(db as never, qui.hubUserId, reg.appKey, { sauf: closes });
      if (seules.length === 1) org = seules[0];
    }
    const ouverte = await appAccessible(db as never, qui.hubUserId, reg.appKey, 'action', { sauf: closes, ...(org ? { tenantId: org } : {}) });
    if (!ouverte) {
      throw new OauthErreur('invalid_target', org ? 'organisation non ouverte à ce compte pour cette application (non membre, coupée, suspendue ou supprimée)' : 'application non ouverte à ce compte dans ses organisations');
    }
    const t = await db.oauthToken.findUnique({ where: { tokenHash: empreinte(p.subject_token) }, select: { expiresAt: true } });
    ttlS = Math.min(ECHANGE_TTL_S, Math.floor(((t?.expiresAt.getTime() ?? 0) - maintenant) / 1000));
    scope = portesPersonne(app);
    const role = isPlatformAdminId(qui.hubUserId) ? ('admin_plateforme' as const) : undefined;
    corps = { sujet: qui.hubUserId, personne: { email: qui.email, orgs: 'orgs' in qui.preuve ? qui.preuve.orgs : [], role }, service: null, clientId: qui.clientId, ...(org ? { organisation: org } : {}) };
  }
  if (ttlS <= 0) throw new OauthErreur('invalid_grant', 'jeton sujet trop proche de son expiration');
  const access = await signerJetonEchange({ ...corps, audience: app, scope, ttlS: Math.min(ttlS, ECHANGE_TTL_S) }, env);
  return { access_token: access, issued_token_type: TYPE_JETON_JWT, token_type: 'Bearer', expires_in: Math.min(ttlS, ECHANGE_TTL_S), scope };
}

/** Audience du coffre clients (VER-284) et ses portées. Un jeton de cette audience est refusé par tout autre service. */
export const AUDIENCE_COFFRE = 'coffre';
export const PORTEES_COFFRE = ['coffre:lecture', 'coffre:ecriture', 'coffre:gestion'] as const;
/** Le Worker refuse au-delà de 5 minutes : l'échange ne dépasse jamais cette durée. */
export const TTL_COFFRE_S = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Échange vers le coffre d'UNE organisation (`veridian_org` obligatoire).
 * - Compte de service : il doit appartenir à cette organisation (un compte plateforme n'en a aucune) et avoir reçu la portée.
 * - Personne : son rôle dans l'organisation décide. Membre : lecture. Propriétaire ou admin : lecture, écriture, gestion.
 */
async function echangerPourCoffre(db: Db, p: Record<string, string | undefined>, env: NodeJS.ProcessEnv) {
  const jetonSujet = p.subject_token ?? '';
  const org = p.veridian_org;
  if (!org || !UUID.test(org)) throw new OauthErreur('invalid_request', 'veridian_org requis : l\'organisation dont on lit le coffre');
  const demandees = (p.scope ?? '').split(' ').filter(Boolean);
  if (demandees.length === 0) throw new OauthErreur('invalid_scope', 'portée du coffre requise');
  if (demandees.some((s) => !(PORTEES_COFFRE as readonly string[]).includes(s))) throw new OauthErreur('invalid_scope', 'portée inconnue du coffre');
  const maintenant = Date.now();
  let ttlS: number;
  let corps: Omit<Parameters<typeof signerJetonEchange>[0], 'audience' | 'ttlS' | 'scope' | 'organisation'>;

  if (jetonSujet.startsWith('mcps_')) {
    const svc = await verifierJetonService(db as never, jetonSujet);
    if (!svc) throw new OauthErreur('invalid_grant', 'jeton de compte de service inconnu, expiré ou révoqué');
    if (svc.tenantId === null) throw new OauthErreur('invalid_target', 'compte plateforme : aucun accès au coffre d\'une organisation');
    if (svc.tenantId !== org) throw new OauthErreur('invalid_target', 'compte d\'une autre organisation');
    if (demandees.some((s) => !svc.scopes.includes(s))) throw new OauthErreur('invalid_scope', 'portée hors du compte');
    ttlS = Math.min(TTL_COFFRE_S, Math.floor((svc.expiresAt.getTime() - maintenant) / 1000));
    corps = { sujet: svc.compteId, personne: null, service: { compteId: svc.compteId, tenantId: svc.tenantId }, clientId: svc.clientId };
    await tracerEchange(db, `service:${svc.compteId}`, AUDIENCE_COFFRE, 'service', svc.compteId);
  } else {
    const qui = await verifierAcces(db as never, jetonSujet);
    if (!qui) throw new OauthErreur('invalid_grant', 'jeton inconnu, expiré ou révoqué');
    if (p.client_id && p.client_id !== qui.clientId) throw new OauthErreur('invalid_grant', 'jeton émis pour un autre client');
    const role = await roleAuHub(db as never, org, qui.hubUserId);
    if (!role) throw new OauthErreur('invalid_target', 'pas membre de cette organisation');
    const permises: readonly string[] = role === 'member' ? ['coffre:lecture'] : PORTEES_COFFRE;
    if (demandees.some((s) => !permises.includes(s))) throw new OauthErreur('invalid_scope', 'rôle insuffisant pour cette portée du coffre');
    const t = await db.oauthToken.findUnique({ where: { tokenHash: empreinte(jetonSujet) }, select: { expiresAt: true } });
    ttlS = Math.min(TTL_COFFRE_S, Math.floor(((t?.expiresAt.getTime() ?? 0) - maintenant) / 1000));
    corps = { sujet: qui.hubUserId, personne: { email: qui.email, orgs: [org], role: undefined }, service: null, clientId: qui.clientId };
  }
  if (ttlS <= 0) throw new OauthErreur('invalid_grant', 'jeton sujet trop proche de son expiration');
  const scope = demandees.join(' ');
  const access = await signerJetonEchange({ ...corps, audience: AUDIENCE_COFFRE, scope, ttlS, organisation: org }, env);
  return { access_token: access, issued_token_type: TYPE_JETON_JWT, token_type: 'Bearer', expires_in: ttlS, scope };
}

async function tracerEchange(db: Pick<Db, 'auditLog'>, acteur: string, app: string, sujet: string, cible: string) {
  await db.auditLog.create({ data: { action: 'oauth.service.exchange', actor: acteur, targetType: 'oauth_service_account', targetId: cible, payload: { app, sujet } } }).catch(() => {});
}
