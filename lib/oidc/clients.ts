/**
 * Inscription des clients OIDC (docs/OIDC-FOURNISSEUR.md, « Clients ») : validation stricte, admin seulement (`app/api/admin/oidc-clients`).
 * Redirections : https sur veridian.site et ses sous-domaines ; `localhost` / 127.0.0.1 pour les essais (boucle locale, RFC 8252).
 * Déconnexion back-channel : https, jamais la boucle locale en clair.
 * Retrait (`DELETE`) : pour le client jetable de la batterie ; un client réel se désactive.
 */
import { z } from 'zod';

export function uriPermise(brut: string, { httpLocal = true }: { httpLocal?: boolean } = {}): boolean {
  let u: URL;
  try {
    u = new URL(brut);
  } catch {
    return false;
  }
  if (u.username || u.password || u.hash) return false;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1') return u.protocol === 'https:' || (httpLocal && u.protocol === 'http:');
  return u.protocol === 'https:' && (h === 'veridian.site' || h.endsWith('.veridian.site'));
}

const Uri = z.string().max(500).refine((u) => uriPermise(u), 'https sur *.veridian.site, ou localhost pour les essais');
const UriBackchannel = z.string().max(500).refine((u) => uriPermise(u, { httpLocal: false }), 'https obligatoire, sur *.veridian.site ou localhost');

export const CreationClient = z
  .object({
    app: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
    redirect_uris: z.array(Uri).min(1).max(10),
    post_logout_redirect_uris: z.array(Uri).max(10).default([]),
    backchannel_logout_uri: UriBackchannel.optional(),
  })
  .strict();

export const GesteClient = z.object({ client_id: z.string().min(1).max(100), action: z.enum(['desactiver', 'activer', 'tourner']) }).strict();

export type VueClient = {
  clientId: string;
  app: string;
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  backchannelLogoutUri: string | null;
  actif: boolean;
  createdAt: Date;
  updatedAt: Date;
  secretTourneLe: Date | null;
};

/** Ce que l'admin lit : jamais `secret_chiffre`. */
export const CHAMPS_VUE = { clientId: true, app: true, redirectUris: true, postLogoutRedirectUris: true, backchannelLogoutUri: true, actif: true, createdAt: true, updatedAt: true, secretTourneLe: true } as const;

export const rendreClient = (c: VueClient) => ({
  client_id: c.clientId,
  app: c.app,
  redirect_uris: c.redirectUris,
  post_logout_redirect_uris: c.postLogoutRedirectUris,
  backchannel_logout_uri: c.backchannelLogoutUri,
  actif: c.actif,
  cree_le: c.createdAt.toISOString(),
  modifie_le: c.updatedAt.toISOString(),
  secret_tourne_le: c.secretTourneLe?.toISOString() ?? null,
});
