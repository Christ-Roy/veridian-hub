/**
 * Connexion d'un espace client à un fournisseur (Microsoft 365, puis Google) : consentement OAuth 2.0 avec PKCE, échange du code, refresh token chiffré
 * PAR TENANT, jeton d'accès court rendu à une app pour UN usage (mail, agenda, contacts). Consentement incrémental : chaque usage demandé s'ajoute aux
 * portées déjà accordées, sans rien redemander. Le refresh token ne sort jamais d'ici. Aucune session Hub n'est requise : la personne ne voit que
 * la fenêtre de consentement du fournisseur, ouverte depuis l'app. L'état du consentement est scellé (chiffré) : il porte l'espace, l'app, les usages,
 * le retour et le verifier PKCE, et expire en dix minutes.
 */
import { createHash, randomBytes } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';

import { writeAuditLog } from '@/lib/admin/audit-log';
import { fetchGarde } from '@/lib/federation/sortie';
import { secretsHubCourant, type SecretsHub } from '@/lib/coffre/secrets';
import { empreinte, oublier, ouvrir, sceller as sceller_coffre, type Emplacement } from '@/lib/coffre/versions';
import { chiffrer, dechiffrer } from '@/lib/ia/coffre';

import { APP_ADMIN, APPS_FOURNISSEURS, FOURNISSEURS, porteesDe, type Fournisseur } from './registre';

export const TRANSACTION_S = 10 * 60;
/** Un jeton qui finit dans les deux minutes est déjà fini pour l'app. */
const MARGE_MS = 2 * 60_000;
const DELAI_MS = 10_000;

export type Db = Pick<PrismaClient, 'fournisseurConnexion' | 'tenant' | 'tenantApp' | 'auditLog'>;
export type Deps = { fetchImpl?: typeof fetchGarde; env?: NodeJS.ProcessEnv; now?: number };

export class ErreurFournisseur extends Error {
  constructor(public readonly raison: string, public readonly statut: number = 400) {
    super(raison);
  }
}

/** Où vivent les jetons d'une connexion au Worker (VER-284) : l'organisation de l'espace, un nom d'empreinte (ni espace ni fournisseur en clair). */
export const TABLE_CONNEXION = 'fournisseur_connexions';
export const GENRE_CONNEXION = 'jeton-fournisseur';
export const emplacementConnexion = (tenantId: string, fournisseur: string): Emplacement => ({
  table: TABLE_CONNEXION,
  organisation: tenantId,
  base: `fx-${empreinte(tenantId, fournisseur)}`,
  genre: GENRE_CONNEXION,
});
export type JetonsConnexion = { acces: string | null; refresh: string };
type Colonnes = { tenantId: string; fournisseur: string; accesChiffre: string | null; refreshChiffre: string };

/** Les jetons d'une ligne : le Worker d'abord (marque dans la colonne), sinon l'ancienne colonne chiffrée (`[coffre][legacy]`). */
export const jetonsDe = (secrets: SecretsHub, l: Colonnes): Promise<JetonsConnexion | null> =>
  ouvrir<JetonsConnexion>(secrets, emplacementConnexion(l.tenantId, l.fournisseur), l.refreshChiffre || l.accesChiffre, () => ({
    acces: l.accesChiffre ? dechiffrer(l.accesChiffre) : null,
    refresh: l.refreshChiffre ? dechiffrer(l.refreshChiffre) : '',
  }));

/** Ce qu'il faut écrire dans les deux colonnes : une marque (Worker), ou les scellés d'avant (Worker absent). */
async function colonnesDe(secrets: SecretsHub, tenantId: string, fournisseur: string, acces: string, refresh: string): Promise<{ accesChiffre: string; refreshChiffre: string }> {
  const m = await sceller_coffre(secrets, emplacementConnexion(tenantId, fournisseur), { acces, refresh });
  return m ? { accesChiffre: m, refreshChiffre: refresh ? m : '' } : { accesChiffre: chiffrer(acces), refreshChiffre: refresh ? chiffrer(refresh) : '' };
}

const base64url = (b: Buffer): string => b.toString('base64url');

/** Identifiant et secret du client, lus dans l'environnement du job. Absents : le fournisseur n'est pas branchable. */
export function clientDe(f: Fournisseur, env: NodeJS.ProcessEnv = process.env): { id: string; secret: string } | null {
  const lue = (nom: string) => env[nom]?.trim().replace(/^"(.*)"$/, '$1') || undefined;
  const [id, secret] = [lue(f.client.id), lue(f.client.secret)];
  return id && secret ? { id, secret } : null;
}

const Etat = z.object({
  t: z.literal('fournisseur'),
  f: z.string(),
  tenantId: z.string().uuid(),
  app: z.string(),
  usages: z.array(z.string()).min(1),
  retour: z.string(),
  verifier: z.string(),
  exp: z.number(),
});
type Etat = z.infer<typeof Etat>;

export const sceller = (e: Etat): string => chiffrer(JSON.stringify(e));
export function ouvrirEtat(scelle: string | null | undefined, now = Date.now()): Etat | null {
  if (!scelle) return null;
  try {
    const e = Etat.parse(JSON.parse(dechiffrer(scelle)));
    return e.exp * 1000 > now ? e : null;
  } catch {
    return null;
  }
}

/** L'adresse de retour que le fournisseur doit rappeler : la même à l'aller et au retour, exactement. */
export const adresseRetour = (f: Fournisseur, base: URL): string => new URL(`/api/fournisseurs/${f.cle}/retour`, base).href;

/** L'espace existe, n'est pas supprimé, et l'app y est activée (interrupteur `tenant_apps` de son propriétaire). */
export async function appAutorisee(db: Pick<Db, 'tenant' | 'tenantApp'>, tenantId: string, appKey: string): Promise<boolean> {
  const t = await db.tenant.findUnique({ where: { id: tenantId }, select: { userId: true, deletedAt: true } });
  if (!t || t.deletedAt) return false;
  const ta = await db.tenantApp.findUnique({ where: { userId_appKey: { userId: t.userId, appKey } }, select: { enabled: true } });
  return ta?.enabled === true;
}

/** L'adresse d'autorisation à ouvrir dans la fenêtre de la personne. Scellée, PKCE S256, portées des seuls usages demandés. */
export function demarrer(i: { f: Fournisseur; tenantId: string; app: string; usages: string[]; retour: string; base: URL }, d: Deps = {}): string {
  const c = clientDe(i.f, d.env);
  if (!c) throw new ErreurFournisseur('non_configure', 503);
  const portees = porteesDe(i.f, i.usages);
  if (!portees) throw new ErreurFournisseur('usage_inconnu', 400);
  const verifier = base64url(randomBytes(32));
  const now = d.now ?? Date.now();
  const etat = sceller({ t: 'fournisseur', f: i.f.cle, tenantId: i.tenantId, app: i.app, usages: i.usages, retour: i.retour, verifier, exp: Math.floor(now / 1000) + TRANSACTION_S });
  const u = new URL(i.f.autorisation);
  const params: Record<string, string> = {
    client_id: c.id,
    response_type: 'code',
    redirect_uri: adresseRetour(i.f, i.base),
    response_mode: 'query',
    scope: portees.join(' '),
    state: etat,
    code_challenge: base64url(createHash('sha256').update(verifier).digest()),
    code_challenge_method: 'S256',
    ...i.f.depart,
  };
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.href;
}

const JetonReponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.coerce.number().positive(),
  refresh_token: z.string().min(1).optional(),
  id_token: z.string().optional(),
  scope: z.string().optional(),
});
type JetonReponse = z.infer<typeof JetonReponse>;

/** Appel du point de jeton du fournisseur, par la sortie gardée. Renvoie la réponse, ou le code d'erreur qu'il donne. */
async function parlerAuJeton(f: Fournisseur, corps: Record<string, string>, d: Deps): Promise<{ ok: true; r: JetonReponse } | { ok: false; erreur: string; statut: number }> {
  const envoi = d.fetchImpl ?? fetchGarde;
  const res = await envoi(f.jeton, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams(corps).toString(),
    signal: AbortSignal.timeout(DELAI_MS),
  });
  const texte = await res.text();
  let json: unknown = {};
  try {
    json = JSON.parse(texte);
  } catch {
    json = {};
  }
  if (!res.ok) {
    const erreur = (json as { error?: unknown }).error;
    return { ok: false, erreur: typeof erreur === 'string' ? erreur.slice(0, 60) : `http_${res.status}`, statut: res.status };
  }
  const p = JetonReponse.safeParse(json);
  return p.success ? { ok: true, r: p.data } : { ok: false, erreur: 'reponse_invalide', statut: 502 };
}

/** Identité du compte, lue dans l'id_token reçu DIRECTEMENT du point de jeton (TLS, par notre client) : son émetteur et son audience sont vérifiés. */
// 05/12 : un compte Microsoft personnel n'a pas toujours d'oid ; sub (stable par application) le remplace.
const IdToken = z.object({ oid: z.string().min(1).optional(), sub: z.string().min(1).optional(), iss: z.string(), aud: z.union([z.string(), z.array(z.string())]), preferred_username: z.string().optional(), email: z.string().optional() });
export function identiteDe(idToken: string, clientId: string, f: Fournisseur = FOURNISSEURS.microsoft): { compteId: string; compte: string | null } {
  const morceaux = idToken.split('.');
  if (morceaux.length !== 3) throw new ErreurFournisseur('id_token_invalide', 502);
  const p = IdToken.safeParse(JSON.parse(Buffer.from(morceaux[1], 'base64url').toString('utf8')));
  if (!p.success) throw new ErreurFournisseur('id_token_invalide', 502);
  const aud = Array.isArray(p.data.aud) ? p.data.aud : [p.data.aud];
  if (!emetteurAccepte(f, p.data.iss) || !aud.includes(clientId)) throw new ErreurFournisseur('id_token_invalide', 502);
  const compteId = p.data.oid ?? p.data.sub;
  if (!compteId) throw new ErreurFournisseur('id_token_invalide', 502);
  return { compteId, compte: (p.data.email ?? p.data.preferred_username ?? null)?.slice(0, 200) ?? null };
}

/** L'émetteur est-il celui du fournisseur ? Exact, ou sous un préfixe finissant par « / » (Microsoft : un émetteur par annuaire). */
export const emetteurAccepte = (f: Fournisseur, iss: string): boolean => f.emetteurs.some((e) => (e.endsWith('/') ? iss.startsWith(e) : iss === e));

const UserInfo = z.object({ sub: z.string().min(1), email: z.string().optional(), preferred_username: z.string().optional() });
/** Sans id_token (Infomaniak le garde parfois) : l'identité se relit au point userinfo du fournisseur, avec le jeton qu'il vient de rendre. */
async function identiteParUserinfo(f: Fournisseur, acces: string, d: Deps): Promise<{ compteId: string; compte: string | null }> {
  if (!f.userinfo) throw new ErreurFournisseur('id_token_absent', 502);
  const envoi = d.fetchImpl ?? fetchGarde;
  const res = await envoi(f.userinfo, { headers: { authorization: `Bearer ${acces}`, accept: 'application/json' }, signal: AbortSignal.timeout(DELAI_MS) });
  if (!res.ok) throw new ErreurFournisseur('userinfo_refuse', 502);
  const p = UserInfo.safeParse(await res.json().catch(() => null));
  if (!p.success) throw new ErreurFournisseur('userinfo_invalide', 502);
  return { compteId: p.data.sub, compte: (p.data.email ?? p.data.preferred_username ?? null)?.slice(0, 200) ?? null };
}

/**
 * Les portées réellement accordées : celles que rend le fournisseur s'il le dit et que le registre le demande (Google), sinon celles demandées.
 * La base (identité) reste : Google la rend sous d'autres noms (`userinfo.email`), et l'identité est déjà prouvée par l'id_token.
 */
export function porteesAccordees(f: Fournisseur, demandees: readonly string[], rendues: string | undefined): string[] {
  if (!f.scopesRendus || !rendues) return [...demandees];
  const r = new Set(rendues.split(/\s+/).filter(Boolean));
  return demandees.filter((p) => f.base.includes(p) || r.has(p));
}

export type Retour = 'connecte' | 'refus' | 'echec';

/**
 * Le retour du fournisseur : un code, ou un refus. Renvoie le résultat et l'adresse où renvoyer la personne. Un état illisible ou expiré lève :
 * on ne sait pas où la renvoyer, la route répond alors sans redirection. Consentement incrémental : les portées accordées s'ajoutent à celles
 * déjà gardées pour cet espace, jamais ne les remplacent.
 */
export async function terminer(i: { f: Fournisseur; query: URLSearchParams; db: Db; base: URL }, d: Deps = {}, secrets: SecretsHub = secretsHubCourant()): Promise<{ statut: Retour; retour: string }> {
  const e = ouvrirEtat(i.query.get('state'), d.now);
  if (!e || e.f !== i.f.cle) throw new ErreurFournisseur('etat_invalide');
  if (i.query.get('error')) return { statut: 'refus', retour: e.retour };
  const code = i.query.get('code');
  const c = clientDe(i.f, d.env);
  if (!code || !c) return { statut: 'echec', retour: e.retour };
  // La page d'administration consent pour un espace vivant sans passer par une app ; son état n'a pu être scellé que derrière une session admin.
  if (e.app === APP_ADMIN) {
    const t = await i.db.tenant.findUnique({ where: { id: e.tenantId }, select: { userId: true, deletedAt: true } });
    if (!t || t.deletedAt) return { statut: 'echec', retour: e.retour };
  } else {
    const appKey = APPS_FOURNISSEURS[e.app]?.appKey;
    if (!appKey || !(await appAutorisee(i.db, e.tenantId, appKey))) return { statut: 'echec', retour: e.retour };
  }
  const portees = porteesDe(i.f, e.usages);
  if (!portees) return { statut: 'echec', retour: e.retour };

  const jeton = await parlerAuJeton(i.f, { grant_type: 'authorization_code', code, redirect_uri: adresseRetour(i.f, i.base), client_id: c.id, client_secret: c.secret, code_verifier: e.verifier, ...(i.f.renouvelerSansScope ? {} : { scope: portees.join(' ') }) }, d);
  if (!jeton.ok) {
    console.error(JSON.stringify({ tag: '[fournisseur]', level: 'error', fournisseur: i.f.cle, etape: 'code', erreur: jeton.erreur, statut: jeton.statut }));
    return { statut: 'echec', retour: e.retour };
  }
  const id = jeton.r.id_token ? identiteDe(jeton.r.id_token, c.id, i.f) : await identiteParUserinfo(i.f, jeton.r.access_token, d);
  const now = d.now ?? Date.now();
  const existant = await i.db.fournisseurConnexion.findUnique({ where: { tenantId_fournisseur: { tenantId: e.tenantId, fournisseur: i.f.cle } } });
  // Un autre compte que celui déjà relié : on repart de zéro, ses portées et son refresh token ne valent rien pour le nouveau.
  const memeCompte = existant?.compteId === id.compteId;
  // Sans refresh token neuf, celui du même compte reste ; sinon rien (Infomaniak sans offline) : la connexion dure ce que dure le jeton d'accès.
  const refresh = jeton.r.refresh_token ?? (memeCompte && existant?.refreshChiffre ? ((await jetonsDe(secrets, existant))?.refresh ?? '') : '');
  if (!refresh && !jeton.r.access_token) return { statut: 'echec', retour: e.retour };
  // Incrémental : les portées déjà gardées pour l'espace restent, les nouvelles s'ajoutent.
  const accordees = Array.from(new Set([...(memeCompte && existant?.scopes ? existant.scopes.split(' ') : []), ...porteesAccordees(i.f, portees, jeton.r.scope)]));
  const donnees = {
    compteId: id.compteId,
    compte: id.compte,
    etat: 'active',
    ...(await colonnesDe(secrets, e.tenantId, i.f.cle, jeton.r.access_token, refresh)),
    expireLe: new Date(now + jeton.r.expires_in * 1000),
    scopes: accordees.join(' '),
  };
  await i.db.fournisseurConnexion.upsert({
    where: { tenantId_fournisseur: { tenantId: e.tenantId, fournisseur: i.f.cle } },
    create: { tenantId: e.tenantId, fournisseur: i.f.cle, ...donnees },
    update: donnees,
  });
  // L'ancienne version n'a plus de lien : elle part du Worker.
  if (existant) {
    await oublier(secrets, emplacementConnexion(e.tenantId, i.f.cle), existant.refreshChiffre || existant.accesChiffre);
  }
  await writeAuditLog(i.db as PrismaClient, { action: 'fournisseur.branche', actor: 'systeme:fournisseurs', targetType: 'tenant', targetId: e.tenantId, payload: { fournisseur: i.f.cle, app: e.app, usages: e.usages } as never });
  return { statut: 'connecte', retour: e.retour };
}

export type JetonPour =
  | { statut: 'ok'; access_token: string; expire_le: Date; compte: string | null; scopes: string }
  | { statut: 'absent' | 'a_rebrancher' | 'indisponible' | 'usage_non_accorde' };

/**
 * Le jeton d'accès frais d'un espace pour un fournisseur et UN usage. Refusé si l'usage n'a pas été accordé à cet espace (consentement incrémental).
 * Mis en cache chiffré tant qu'il vaut plus de deux minutes ; sinon renouvelé par le refresh token, qui TOURNE. `invalid_grant` : à rebrancher.
 */
export async function jetonPour(i: { f: Fournisseur; tenantId: string; usage: string | null; db: Pick<Db, 'fournisseurConnexion' | 'auditLog'> }, d: Deps = {}, secrets: SecretsHub = secretsHubCourant()): Promise<JetonPour> {
  const l = await i.db.fournisseurConnexion.findUnique({ where: { tenantId_fournisseur: { tenantId: i.tenantId, fournisseur: i.f.cle } } });
  if (!l) return { statut: 'absent' };
  if (l.etat !== 'active') return { statut: 'a_rebrancher' };
  // usage null : l'identité seule (profil), servie à toute connexion de l'espace.
  const portees = i.usage === null ? [...i.f.base] : porteesDe(i.f, [i.usage]);
  if (!portees) return { statut: 'usage_non_accorde' };
  const accordees = l.scopes.split(' ');
  if (!portees.every((p) => accordees.includes(p))) return { statut: 'usage_non_accorde' };
  const now = d.now ?? Date.now();
  const jetons = await jetonsDe(secrets, l);
  if (jetons?.acces && l.expireLe && l.expireLe.getTime() - now > MARGE_MS) {
    return { statut: 'ok', access_token: jetons.acces, expire_le: l.expireLe, compte: l.compte, scopes: l.scopes };
  }
  // Pas de refresh token gardé (fournisseur sans offline) : le jeton fini, la personne reconsent.
  if (!l.refreshChiffre) return { statut: 'a_rebrancher' };
  const c = clientDe(i.f, d.env);
  if (!c) return { statut: 'indisponible' };
  const r = await parlerAuJeton(i.f, { grant_type: 'refresh_token', refresh_token: jetons?.refresh ?? '', client_id: c.id, client_secret: c.secret, ...(i.f.renouvelerSansScope ? {} : { scope: portees.join(' ') }) }, d);
  if (!r.ok) {
    if (r.erreur === 'invalid_grant' || r.erreur === 'interaction_required' || r.erreur === 'consent_required') {
      await i.db.fournisseurConnexion.updateMany({ where: { id: l.id }, data: { etat: 'a_rebrancher' } });
      await writeAuditLog(i.db as PrismaClient, { action: 'fournisseur.a_rebrancher', actor: 'systeme:fournisseurs', targetType: 'tenant', targetId: i.tenantId, payload: { fournisseur: i.f.cle, erreur: r.erreur } as never });
      return { statut: 'a_rebrancher' };
    }
    return { statut: 'indisponible' };
  }
  const expireLe = new Date(now + r.r.expires_in * 1000);
  // Le refresh token tourne : on garde le neuf s'il vient, sinon l'actuel. Écriture conditionnelle : un autre renouvellement a pu passer.
  const colonnes = await colonnesDe(secrets, i.tenantId, i.f.cle, r.r.access_token, r.r.refresh_token ?? jetons?.refresh ?? '');
  const { count } = await i.db.fournisseurConnexion.updateMany({
    where: { id: l.id, refreshChiffre: l.refreshChiffre },
    data: { ...colonnes, expireLe, etat: 'active' },
  });
  // Gagné : l'ancienne version part. Perdu (un autre renouvellement est passé) : c'est la nôtre qui part.
  await oublier(secrets, emplacementConnexion(i.tenantId, i.f.cle), count ? l.refreshChiffre || l.accesChiffre : colonnes.refreshChiffre || colonnes.accesChiffre);
  await writeAuditLog(i.db as PrismaClient, { action: 'fournisseur.rafraichi', actor: 'systeme:fournisseurs', targetType: 'tenant', targetId: i.tenantId, payload: { fournisseur: i.f.cle, usage: i.usage, expire_le: expireLe.toISOString() } as never });
  return { statut: 'ok', access_token: r.r.access_token, expire_le: expireLe, compte: l.compte, scopes: l.scopes };
}
