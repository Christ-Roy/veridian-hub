/**
 * Connexion par code reçu par mail (15/12, ordre de Robert relayé par Academy : une stagiaire sans mot de passe entre en une étape).
 * Un code à 6 chiffres, valable 10 min, usage unique, cinq essais. Le code prouve l'adresse : un compte existant l'entre, une adresse
 * inconnue crée le compte comme une inscription. Le mail porte aussi un lien qui reprend le code (un clic, pas une saisie).
 * Primitives reprises de l'adresse secondaire (lib/adresses) : même durée, mêmes essais, même empreinte HMAC, même essai compté avant la comparaison.
 */
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';

import { writeAuditLog } from '@/lib/admin/audit-log';
import { CODE_MIN, ESSAIS_MAX, titulaireSecondaire } from '@/lib/adresses';
import { normaliserEmail } from '@/lib/auth/email-normalize';
import { prouverParMail } from '@/lib/auth/email-proof-provider';
import { RateLimiter } from '@/lib/auth/rate-limit';
import { aiguiller } from '@/lib/federation/connexion';
import { sendMail } from '@/lib/email/send';
import { renderConnexionCodeEmail } from '@/lib/email/templates/connexion-code';
import { getURL } from '@/utils/helpers';

/** Par adresse visée, quelle que soit l'IP : pas de bombardement d'une boîte. Même plafond que l'adresse secondaire. */
export const codesConnexionParAdresse = new RateLimiter({ capacity: 4, windowMs: 60 * 60_000, name: 'connexion-code-adresse' });
/** Par IP, pour les demandes : un balayage d'adresses bute ici. */
export const codesConnexionParIp = new RateLimiter({ capacity: 10, windowMs: 15 * 60_000, name: 'connexion-code-ip' });
/** Par IP, pour les vérifications : cinq essais par code ne suffisent pas à borner une rafale sur plusieurs codes. */
export const verifsConnexionParIp = new RateLimiter({ capacity: 30, windowMs: 60_000, name: 'connexion-code-verif-ip' });

type Db = Pick<PrismaClient, 'connexionCode' | 'user' | 'userEmail' | 'account' | 'auditLog' | 'tenant' | 'tenantIdp' | 'tenantConnexion'>;
type Env = NodeJS.ProcessEnv;
export type UtilisateurCode = { id: string; email: string; name: string | null; image: string | null };
export type VerdictCode = { etat: 'ok'; user: UtilisateurCode } | { etat: 'invalide' | 'mfa' | 'secondaire' };
export type DemandeCode = { etat: 'demande' } | { etat: 'fournisseur'; vers: string } | { etat: 'trop' };

type Deps = { env?: Env; now?: Date; send?: typeof sendMail; alCreation?: (u: UtilisateurCode) => Promise<void> };

const secret = (env: Env): string => {
  if (!env.AUTH_SECRET) throw new Error('AUTH_SECRET absent');
  return env.AUTH_SECRET;
};

/** Clé de ligne : l'empreinte de l'adresse. La base ne garde jamais l'adresse en clair pour un code. */
const cleDe = (email: string, env: Env): string => createHmac('sha256', secret(env)).update(`connexion-cle:${email}`).digest('hex');
const empreinteCode = (cle: string, code: string, env: Env): string => createHmac('sha256', secret(env)).update(`connexion:${cle}:${code}`).digest('hex');

/**
 * Demande un code. La réponse ne dépend pas de l'existence du compte : un mail part pour toute adresse qui passe les débits.
 * Un domaine d'organisation à connexion obligatoire n'envoie rien : il aiguille vers son fournisseur (le domaine ne prouve rien).
 */
export async function demanderCodeConnexion(db: Db, brut: string, deps: Deps = {}): Promise<DemandeCode> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? new Date();
  const email = normaliserEmail(brut);
  const cle = cleDe(email, env);
  if (!(await codesConnexionParAdresse.enforce(cle)).ok) return { etat: 'trop' };
  const aig = await aiguiller(db, email);
  if (aig) return { etat: 'fournisseur', vers: `/connexion/${aig.porte}` };
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const ligne = { codeEmpreinte: empreinteCode(cle, code, env), essais: 0, expireLe: new Date(now.getTime() + CODE_MIN * 60_000) };
  await db.connexionCode.upsert({ where: { cle }, create: { cle, ...ligne }, update: ligne });
  const lien = `${getURL()}/auth/code?e=${encodeURIComponent(email)}&c=${code}`;
  await (deps.send ?? sendMail)({ to: email, ...renderConnexionCodeEmail({ code, lien, minutes: CODE_MIN }) });
  return { etat: 'demande' };
}

/**
 * Vérifie et consomme le code. L'essai est compté AVANT la comparaison : deux requêtes simultanées n'en gagnent pas plus.
 * Un compte protégé par la double vérification ne passe pas ici (la session n'est pas une étape de la 2FA). Une adresse secondaire
 * d'un autre compte n'ouvre rien. Un compte neuf naît comme à l'inscription, adresse prouvée.
 */
export async function verifierCodeConnexion(db: Db, brut: string, code: string, deps: Deps = {}): Promise<VerdictCode> {
  const env = deps.env ?? process.env;
  const now = deps.now ?? new Date();
  const email = normaliserEmail(brut);
  if (!/^\d{6}$/.test(code)) return { etat: 'invalide' };
  const cle = cleDe(email, env);
  const essai = await db.connexionCode.updateMany({ where: { cle, expireLe: { gt: now }, essais: { lt: ESSAIS_MAX } }, data: { essais: { increment: 1 } } });
  if (essai.count !== 1) return { etat: 'invalide' };
  const l = await db.connexionCode.findUnique({ where: { cle }, select: { codeEmpreinte: true } });
  if (!l || !timingSafeEqual(Buffer.from(l.codeEmpreinte, 'hex'), Buffer.from(empreinteCode(cle, code, env), 'hex'))) return { etat: 'invalide' };
  const consomme = await db.connexionCode.deleteMany({ where: { cle, codeEmpreinte: l.codeEmpreinte } });
  if (consomme.count !== 1) return { etat: 'invalide' };

  const existant = await db.user.findUnique({ where: { email }, select: { id: true, email: true, name: true, image: true, emailVerified: true, mfaEnabled: true } });
  if (existant?.mfaEnabled) return { etat: 'mfa' };
  if (!existant && (await titulaireSecondaire(db, email))) return { etat: 'secondaire' };

  if (existant) {
    // Le code prouve l'adresse, comme le lien de preuve : liaisons OAuth non prouvées retirées, mot de passe conservé.
    if (!existant.emailVerified) await prouverParMail(db, existant.id);
    await writeAuditLog(db as PrismaClient, { action: 'connexion.code', actor: `user:${existant.id}`, targetType: 'user', targetId: existant.id, payload: { cree: false } });
    return { etat: 'ok', user: { id: existant.id, email: existant.email, name: existant.name, image: existant.image } };
  }

  // Inscription : mêmes effets que `app/api/auth/signup` (hub_user_id = supabaseUserId, pas de mot de passe), adresse prouvée d'emblée.
  const id = globalThis.crypto.randomUUID();
  const cree = await db.user.create({ data: { id, email, supabaseUserId: id, emailVerified: now }, select: { id: true, email: true, name: true, image: true } });
  await writeAuditLog(db as PrismaClient, { action: 'connexion.code', actor: `user:${id}`, targetType: 'user', targetId: id, payload: { cree: true } });
  const utilisateur = { id: cree.id, email: cree.email, name: cree.name, image: cree.image };
  try {
    await deps.alCreation?.(utilisateur);
  } catch (err) {
    // Best-effort, comme l'inscription : un échec d'espace ou de mesure ne défait pas le compte.
    console.error('[connexion-code] creation', err instanceof Error ? err.message.slice(0, 160) : 'erreur');
  }
  return { etat: 'ok', user: utilisateur };
}
