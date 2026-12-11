/**
 * Vérification des jetons du coffre (VER-284 / coordination Hub). Le Worker n'accepte QUE des JWT ES256 signés par le Hub,
 * de 5 minutes au plus, `iss` = le Hub, `aud` = `coffre`. La clé publique vient du JWKS du Hub ; une clé retirée du JWKS
 * (rotation de MCP_SIGNING_JWK) invalide tout jeton qu'elle a signé, au plus après la durée de cache du JWKS.
 */
import { octetsDepuisB64url, octetsDepuisTexte, texteDepuisOctets } from './base64';
import { ORGANISATION_PLATEFORME, type Jwk, type Jwks, type Revendications, type Scope } from './types';

export const AUDIENCE = 'coffre';
/** Durée maximale d'un jeton, en secondes (`exp - iat`). */
export const DUREE_MAX_S = 300;
/** Tolérance sur `iat` dans le futur (dérive d'horloge). */
const DERIVE_S = 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPES: readonly Scope[] = ['coffre:lecture', 'coffre:ecriture', 'coffre:gestion'];

export class JetonRefuse extends Error {
  constructor(public readonly raison: string) {
    super(raison);
  }
}

export interface OptionsJeton {
  issuer: string;
  /** Le JWKS du Hub. `forcer` : relire le point, une clé inconnue peut être nouvelle. */
  obtenirJwks: (forcer: boolean) => Promise<Jwks>;
  /** Horloge en secondes. */
  maintenant: number;
}

/**
 * Pas de cache de clés ici : une clé retirée du JWKS doit cesser de valoir. La seule mémoire est celle du JWKS
 * (index.ts, durée bornée), et chaque vérification repart de ce JWKS.
 */
async function cleDeKid(kid: string, o: OptionsJeton): Promise<CryptoKey> {
  let jwk = (await o.obtenirJwks(false)).keys.find((k) => k.kid === kid);
  if (!jwk) jwk = (await o.obtenirJwks(true)).keys.find((k) => k.kid === kid);
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256') throw new JetonRefuse('cle_inconnue');
  // Une clé privée n'a rien à faire dans un JWKS : on ne garde que la partie publique.
  const publique: Jwk = { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, kid };
  return crypto.subtle.importKey('jwk', publique, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
}

/** Vérifie signature et revendications, et renvoie les revendications. Lève JetonRefuse, avec la raison, sinon. */
export async function verifierJeton(jeton: string, o: OptionsJeton): Promise<Revendications> {
  const morceaux = jeton.split('.');
  if (morceaux.length !== 3) throw new JetonRefuse('format');
  const [h, p, s] = morceaux;
  let entete: { alg?: unknown; kid?: unknown };
  let rev: Partial<Revendications> & Record<string, unknown>;
  try {
    entete = JSON.parse(texteDepuisOctets(octetsDepuisB64url(h)));
    rev = JSON.parse(texteDepuisOctets(octetsDepuisB64url(p)));
  } catch {
    throw new JetonRefuse('format');
  }
  // Seul ES256 : jamais `none`, jamais HS256 (une clé publique ne doit pas servir de secret HMAC).
  if (entete.alg !== 'ES256') throw new JetonRefuse('alg');
  if (typeof entete.kid !== 'string' || entete.kid === '') throw new JetonRefuse('kid');
  const cle = await cleDeKid(entete.kid, o);
  const signature = octetsDepuisB64url(s);
  if (signature.length !== 64) throw new JetonRefuse('signature');
  const signe = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, cle, signature, octetsDepuisTexte(`${h}.${p}`));
  if (!signe) throw new JetonRefuse('signature');

  if (rev.iss !== o.issuer) throw new JetonRefuse('emetteur');
  const audiences = Array.isArray(rev.aud) ? rev.aud : [rev.aud];
  if (audiences.indexOf(AUDIENCE) < 0) throw new JetonRefuse('audience');
  if (typeof rev.exp !== 'number' || typeof rev.iat !== 'number') throw new JetonRefuse('temps');
  if (rev.exp <= o.maintenant) throw new JetonRefuse('expire');
  if (rev.iat > o.maintenant + DERIVE_S) throw new JetonRefuse('iat_futur');
  if (rev.exp - rev.iat > DUREE_MAX_S || rev.exp <= rev.iat) throw new JetonRefuse('duree');
  if (typeof rev.veridian_org !== 'string' || (!UUID.test(rev.veridian_org) && rev.veridian_org !== ORGANISATION_PLATEFORME)) throw new JetonRefuse('organisation');
  if (typeof rev.sub !== 'string' || rev.sub === '') throw new JetonRefuse('sujet');
  // Les deux formes existent : tableau (jetons du Hub pour le coffre) et chaîne séparée par espaces (RFC 8693, échange VER-283).
  const brutes: unknown = rev.scope;
  const portees: unknown[] = typeof brutes === 'string' ? brutes.split(' ').filter(Boolean) : Array.isArray(brutes) ? brutes : [];
  if (portees.length === 0 || !portees.every((x) => typeof x === 'string' && SCOPES.indexOf(x as Scope) >= 0)) throw new JetonRefuse('portee');
  rev.scope = portees as Scope[];
  if (rev.veridian_sujet !== 'personne' && rev.veridian_sujet !== 'service' && rev.veridian_sujet !== 'hub') throw new JetonRefuse('type_sujet');
  // La plateforme n'est désignable que par le Hub : une personne, une app ou un compte ne lit jamais ses secrets.
  if (rev.veridian_org === ORGANISATION_PLATEFORME && rev.veridian_sujet !== 'hub') throw new JetonRefuse('organisation_reservee');
  if (rev.app !== undefined && (typeof rev.app !== 'string' || rev.app === '')) throw new JetonRefuse('app');
  return rev as Revendications;
}
