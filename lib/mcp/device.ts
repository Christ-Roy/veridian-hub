/**
 * Device flow (RFC 8628) pour la CLI `veridian` (VER-282, docs/CONTRAT-CLI.md §7). Le code d'appareil reste sur la machine, le code
 * utilisateur se saisit sur /oauth/device après connexion au Hub. Jetons émis comme pour le code + PKCE (même famille, même rotation).
 */
import { randomBytes } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';

import { CODE_TTL_S, DEVICE_INTERVAL_S, DEVICE_TTL_S, MCP_SCOPE, hubIssuer, mcpResource } from './config';
import { empreinte, jetonAleatoire } from './crypto';
import { OauthErreur, compteValable, emettre } from './oauth';

type Db = Pick<PrismaClient, 'oauthClient' | 'oauthCode' | 'oauthDeviceCode' | 'oauthToken' | 'user'>;

/** 32 caractères sans 0, O, 1, I : lisible à l'oral et à la main. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SLOW_DOWN_PAS_S = 5;

/** Code utilisateur brut (8 caractères). Affiché `XXXX-XXXX`. */
export function codeUtilisateur(): string {
  const octets = randomBytes(8);
  let s = '';
  for (let i = 0; i < octets.length; i++) s += ALPHABET[octets[i] % ALPHABET.length];
  return s;
}

/** Forme saisie → 8 caractères normalisés, ou null si illisible. Tolère espaces, tirets, minuscules. */
export function normaliserCodeUtilisateur(brut: string): string | null {
  const s = brut.toUpperCase().replace(/[\s-]/g, '');
  if (s.length !== 8 || s.split('').some((c) => !ALPHABET.includes(c))) return null;
  return s;
}

export const affichage = (s: string) => `${s.slice(0, 4)}-${s.slice(4)}`;

export async function demanderAppareil(db: Db, p: Record<string, string | undefined>, env: NodeJS.ProcessEnv = process.env) {
  if (!p.client_id) throw new OauthErreur('invalid_request', 'client_id requis');
  const client = await db.oauthClient.findUnique({ where: { clientId: p.client_id } });
  if (!client) throw new OauthErreur('invalid_client', 'client inconnu');
  const resource = p.resource || mcpResource(env);
  if (resource.replace(/\/+$/, '') !== mcpResource(env)) throw new OauthErreur('invalid_target', 'ressource inconnue');
  const deviceCode = jetonAleatoire('mcpd');
  const brut = codeUtilisateur();
  await db.oauthDeviceCode.create({
    data: {
      deviceHash: empreinte(deviceCode),
      userCodeHash: empreinte(brut),
      clientId: client.clientId,
      scope: MCP_SCOPE,
      resource: mcpResource(env),
      status: 'pending',
      intervalS: DEVICE_INTERVAL_S,
      expiresAt: new Date(Date.now() + DEVICE_TTL_S * 1000),
    },
  });
  const iss = hubIssuer(env);
  const user_code = affichage(brut);
  return {
    device_code: deviceCode,
    user_code,
    verification_uri: `${iss}/oauth/device`,
    verification_uri_complete: `${iss}/oauth/device?user_code=${encodeURIComponent(user_code)}`,
    expires_in: DEVICE_TTL_S,
    interval: DEVICE_INTERVAL_S,
  };
}

/** Grant urn:ietf:params:oauth:grant-type:device_code. */
export async function echangerAppareil(db: Db, p: Record<string, string | undefined>) {
  if (!p.device_code || !p.client_id) throw new OauthErreur('invalid_request', 'device_code et client_id requis');
  const d = await db.oauthDeviceCode.findUnique({ where: { deviceHash: empreinte(p.device_code) } });
  if (!d || d.clientId !== p.client_id) throw new OauthErreur('invalid_grant', 'device_code inconnu');
  const maintenant = Date.now();
  if (d.expiresAt.getTime() <= maintenant) throw new OauthErreur('expired_token', 'code expiré : relancez la connexion');
  if (d.status === 'denied') throw new OauthErreur('access_denied', 'connexion refusée');
  if (d.status === 'used') throw new OauthErreur('invalid_grant', 'code déjà échangé');
  if (d.lastPollAt && maintenant - d.lastPollAt.getTime() < d.intervalS * 1000) {
    await db.oauthDeviceCode.update({ where: { deviceHash: d.deviceHash }, data: { lastPollAt: new Date(maintenant), intervalS: d.intervalS + SLOW_DOWN_PAS_S } });
    throw new OauthErreur('slow_down', 'interrogation trop rapide : attendez davantage');
  }
  await db.oauthDeviceCode.update({ where: { deviceHash: d.deviceHash }, data: { lastPollAt: new Date(maintenant) } });
  if (d.status === 'pending') throw new OauthErreur('authorization_pending', 'en attente de la validation sur le Hub', 400);
  // Approuvé : usage unique, atomique (deux interrogations simultanées, un seul jeton).
  const pris = await db.oauthDeviceCode.updateMany({ where: { deviceHash: d.deviceHash, status: 'approved' }, data: { status: 'used' } });
  if (pris.count !== 1) throw new OauthErreur('invalid_grant', 'code déjà échangé');
  if (!d.hubUserId || !(await compteValable(db, d.hubUserId, new Date(d.createdAt)))) throw new OauthErreur('invalid_grant', 'compte indisponible');
  return emettre(db, { clientId: d.clientId, hubUserId: d.hubUserId, scope: d.scope, resource: d.resource, orgs: d.orgs, services: d.services });
}

export type Decision = { ok: true; clientName: string } | { ok: false; erreur: string };

/** Décision de la personne sur /oauth/device (session vérifiée par la route). Code expiré, inconnu ou déjà traité : refus net. */
export async function decider(
  db: Db,
  p: { userCode: string; hubUserId: string; orgs: string[]; services: boolean; autoriser: boolean },
): Promise<Decision> {
  const brut = normaliserCodeUtilisateur(p.userCode);
  if (!brut) return { ok: false, erreur: 'code_illisible' };
  const d = await db.oauthDeviceCode.findUnique({ where: { userCodeHash: empreinte(brut) } });
  if (!d || d.expiresAt.getTime() <= Date.now()) return { ok: false, erreur: 'code_inconnu_ou_expire' };
  if (d.status !== 'pending') return { ok: false, erreur: 'deja_traite' };
  const client = await db.oauthClient.findUnique({ where: { clientId: d.clientId } });
  const maj = await db.oauthDeviceCode.updateMany({
    where: { userCodeHash: d.userCodeHash, status: 'pending' },
    data: { status: p.autoriser ? 'approved' : 'denied', hubUserId: p.hubUserId, orgs: p.orgs, services: p.services },
  });
  if (maj.count !== 1) return { ok: false, erreur: 'deja_traite' };
  return { ok: true, clientName: client?.name ?? 'CLI' };
}

/** Le code de consentement est le même que pour le code + PKCE : on réutilise sa durée. */
export const DUREE_CONSENTEMENT_S = CODE_TTL_S;
