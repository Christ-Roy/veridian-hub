/**
 * Alerte de volume anormal (VER-284). Chaque lecture de valeur compte pour (organisation, heure). Au-delà du seuil, le
 * Worker prévient le Hub une seule fois par heure, par POST signé (HMAC-SHA256 de `${horodatage}.${corps}`, secret
 * partagé `COFFRE_ALERTE_SECRET`). Le corps ne porte jamais de valeur ni d'adresse : identifiants et compteurs seulement.
 * Si l'envoi échoue, l'heure reste marquée : l'alerte est perdue pour cette heure, le journal d'erreur le dit sans secret.
 */
import { hexDepuisOctets, octetsDepuisTexte } from './base64';
import { compterLecture, prendreAlerte } from './donnees';
import type { D1Like, Env } from './types';

export const SEUIL_PAR_DEFAUT = 500;
export const EVENEMENT_ALERTE = 'coffre.lecture_anormale';

export function heureDe(maintenant: number): string {
  return new Date(maintenant).toISOString().slice(0, 13);
}

export function seuilDe(env: Env): number {
  const n = Number(env.SEUIL_LECTURES_HEURE);
  return Number.isFinite(n) && n > 0 ? n : SEUIL_PAR_DEFAUT;
}

export async function signerCorps(secret: string, horodatage: number, corps: string): Promise<string> {
  const cle = await crypto.subtle.importKey('raw', octetsDepuisTexte(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', cle, octetsDepuisTexte(`${horodatage}.${corps}`));
  return hexDepuisOctets(new Uint8Array(sig));
}

/** Compte la lecture ; renvoie true si l'alerte vient d'être envoyée pour cette heure. */
export async function compterEtAlerter(
  db: D1Like,
  env: Env,
  org: string,
  maintenant: number,
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<boolean> {
  const heure = heureDe(maintenant);
  const seuil = seuilDe(env);
  const lectures = await compterLecture(db, org, heure);
  if (lectures <= seuil) return false;
  if (!(await prendreAlerte(db, org, heure, new Date(maintenant).toISOString()))) return false;
  const corps = JSON.stringify({ evenement: EVENEMENT_ALERTE, org, heure, lectures, seuil });
  const signature = await signerCorps(env.COFFRE_ALERTE_SECRET, maintenant, corps);
  try {
    const r = await fetchImpl(env.ALERTE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-coffre-horodatage': String(maintenant), 'x-coffre-signature': signature },
      body: corps,
    });
    if (!r.ok) console.error(JSON.stringify({ tag: '[coffre-clients]', msg: 'alerte refusée par le Hub', statut: r.status }));
    return r.ok;
  } catch {
    console.error(JSON.stringify({ tag: '[coffre-clients]', msg: 'alerte non envoyée' }));
    return false;
  }
}
