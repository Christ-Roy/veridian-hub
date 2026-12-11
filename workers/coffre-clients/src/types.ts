/** Types du Worker coffre-clients. Minimaux, sans dépendance à @cloudflare/workers-types (le dépôt est typé à part). */

export type Scope = 'coffre:lecture' | 'coffre:ecriture' | 'coffre:gestion';
/** `hub` : le Hub lui-même, pour ses propres secrets (jamais rendu à un tiers, voir docs/COFFRE.md). */
export type Sujet = 'personne' | 'service' | 'hub';
/** Organisation réservée aux secrets de la plateforme : seul un jeton `hub` peut la désigner. */
export const ORGANISATION_PLATEFORME = 'plateforme';

export type Jwk = { kty?: string; crv?: string; x?: string; y?: string; kid?: string; d?: string; [cle: string]: unknown };
export type Jwks = { keys: Jwk[] };

/** Revendications d'un jeton du Hub. `sub` : hub_user_id (personne), nom du compte (service), `app:<app>` (app). */
export interface Revendications {
  iss: string;
  aud: string | string[];
  sub: string;
  iat: number;
  exp: number;
  jti?: string;
  veridian_org: string;
  scope: Scope[];
  veridian_sujet: Sujet;
  app?: string;
}

/** Ligne de la table `secrets` (D1). Jamais de clair. */
export interface LigneSecret {
  id: string;
  org: string;
  nom: string;
  genre: string;
  app: string | null;
  scelle: string;
  empreinte: string;
  fin: string;
  cree_le: string;
  tourne_le: string | null;
  dernier_usage: string | null;
  auteur: string;
}

export type MetaSecret = Omit<LigneSecret, 'scelle' | 'empreinte' | 'org'>;

export interface LigneAudit {
  id: number;
  quand: string;
  qui: string;
  org: string;
  nom: string | null;
  app: string | null;
  action: string;
}

/** Sous-ensemble de l'API D1 utilisé par le Worker (prepare / bind / first / all / run). */
export interface RequeteD1 {
  bind(...valeurs: unknown[]): RequeteD1;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ meta?: { changes?: number } }>;
}
export interface D1Like {
  prepare(sql: string): RequeteD1;
}

export interface Env {
  DB: D1Like;
  /** Clé maîtresse : 32 octets en base64, secret du Worker. Ne sort jamais de Cloudflare. */
  COFFRE_MAITRE: string;
  /** Secret partagé avec le Hub pour l'alerte de volume (secret du Worker). */
  COFFRE_ALERTE_SECRET: string;
  /** JWKS du Hub. */
  JWKS_URL: string;
  /** `iss` attendu : l'URL du Hub. */
  ISSUER: string;
  /** Point d'alerte du Hub. */
  ALERTE_URL: string;
  /** Lectures par organisation et par heure au-delà desquelles le Hub est prévenu. */
  SEUIL_LECTURES_HEURE?: string;
}

/** Dépendances injectées : tests et production partagent le même code. */
export interface Deps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  maintenant: () => number;
}
