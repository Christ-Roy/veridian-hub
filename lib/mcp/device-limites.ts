/**
 * Limites du device flow (VER-282, consigne 11/12) : le code utilisateur ne fait que 40 bits, donc chaque saisie est comptée.
 * - décision (/oauth/device) : 10 par 10 min par personne ET 10 par 10 min par IP ;
 * - demande d'appareil : 20 par 10 min par IP.
 * Les limiteurs sont injectables pour les tests (ils s'appuient sur la base).
 */
import { RateLimiter } from '@/lib/auth/rate-limit';

const FENETRE_MS = 10 * 60_000;

export const limiteDecisionPersonne = new RateLimiter({ capacity: 10, windowMs: FENETRE_MS, name: 'device-decision-personne' });
export const limiteDecisionIp = new RateLimiter({ capacity: 10, windowMs: FENETRE_MS, name: 'device-decision-ip' });
export const limiteDemandeIp = new RateLimiter({ capacity: 20, windowMs: FENETRE_MS, name: 'device-demande-ip' });

type Limiteur = { enforce(key: string): Promise<{ ok: boolean; retryAfterSeconds?: number }> };

/** Secondes d'attente si une décision est refusée (personne ou IP), null sinon. */
export async function attenteDecision(
  p: { hubUserId: string; ip: string },
  deps: { personne: Limiteur; ip: Limiteur } = { personne: limiteDecisionPersonne, ip: limiteDecisionIp },
): Promise<number | null> {
  const parIp = await deps.ip.enforce(p.ip);
  if (!parIp.ok) return parIp.retryAfterSeconds ?? 600;
  const parPersonne = await deps.personne.enforce(p.hubUserId);
  if (!parPersonne.ok) return parPersonne.retryAfterSeconds ?? 600;
  return null;
}

/** Secondes d'attente si une demande d'appareil est refusée pour cette IP, null sinon. */
export async function attenteDemande(ip: string, deps: { ip: Limiteur } = { ip: limiteDemandeIp }): Promise<number | null> {
  const r = await deps.ip.enforce(ip);
  return r.ok ? null : (r.retryAfterSeconds ?? 600);
}
