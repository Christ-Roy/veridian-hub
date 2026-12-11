/**
 * Client HTTP du Worker `coffre-clients` (VER-284). Chaque appel porte un jeton déjà émis par le Hub (jeton-coffre.ts).
 * Pas de Prisma ici ; pas de clé non plus. Les erreurs du Worker deviennent des ErreurCoffre avec leur raison, jamais un
 * message brut (qui pourrait porter une valeur).
 */
import { ErreurCoffre } from './service';
import type { CoffreClients, LigneAudit, Meta } from './magasin';

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

const RAISONS_REFUS = new Set(['nom_pris', 'nom_invalide', 'genre_invalide', 'app_invalide', 'valeur_invalide', 'valeur_identique', 'introuvable', 'sujet_refuse', 'app_refusee', 'portee_absente']);

async function raisonDe(r: Response): Promise<string> {
  try {
    const x = (await r.json()) as { erreur?: unknown };
    return typeof x.erreur === 'string' ? x.erreur : 'erreur_worker';
  } catch {
    return 'erreur_worker';
  }
}

export function clientCoffreCloudflare(url: string, fetchImpl: Fetch = (u, i) => fetch(u, i)): CoffreClients {
  const base = url.replace(/\/+$/, '');

  async function appel(methode: string, chemin: string, jeton: string, corps?: unknown): Promise<Response> {
    // Pas d'URL posée (COFFRE_WORKER_URL absente) : le coffre est indisponible, rien d'autre.
    if (!base) throw new ErreurCoffre('coffre_indisponible', 503);
    const init: RequestInit = {
      method: methode,
      headers: { authorization: `Bearer ${jeton}`, ...(corps !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: corps === undefined ? undefined : JSON.stringify(corps),
    };
    let r: Response;
    try {
      r = await fetchImpl(`${base}${chemin}`, init);
    } catch {
      throw new ErreurCoffre('coffre_indisponible', 503);
    }
    if (r.ok) return r;
    const raison = await raisonDe(r);
    if (r.status === 401 || r.status === 403) throw new ErreurCoffre(raison === 'erreur_worker' ? 'jeton_refuse' : raison, 403);
    if (r.status === 404 && raison === 'introuvable') throw new ErreurCoffre('introuvable', 404);
    if (r.status === 409 || r.status === 400) throw new ErreurCoffre(RAISONS_REFUS.has(raison) ? raison : 'requete_invalide', r.status);
    throw new ErreurCoffre('coffre_indisponible', 503);
  }

  return {
    async lister(jeton) {
      const x = (await (await appel('GET', '/secrets', jeton)).json()) as { secrets: Array<Record<string, unknown>> };
      return x.secrets.map((s): Meta => ({
        id: String(s.id),
        nom: String(s.nom),
        genre: String(s.genre),
        app: s.app === null || s.app === undefined ? null : String(s.app),
        fin: String(s.fin),
        creeLe: String(s.cree_le),
        tourneLe: s.tourne_le === null || s.tourne_le === undefined ? null : String(s.tourne_le),
        dernierUsage: s.dernier_usage === null || s.dernier_usage === undefined ? null : String(s.dernier_usage),
        auteur: String(s.auteur),
      }));
    },
    async poser(jeton, n) {
      return (await (await appel('POST', '/secrets', jeton, n)).json()) as { id: string; fin: string };
    },
    async tourner(jeton, id, valeur) {
      return (await (await appel('PUT', `/secrets/${encodeURIComponent(id)}`, jeton, { valeur })).json()) as { id: string; fin: string };
    },
    async supprimer(jeton, id) {
      const r = await appel('DELETE', `/secrets/${encodeURIComponent(id)}`, jeton);
      return r.ok;
    },
    async valeur(jeton, nom) {
      try {
        const r = await appel('GET', `/secrets/valeur?nom=${encodeURIComponent(nom)}`, jeton);
        return (await r.json()) as { nom: string; genre: string; app: string | null; valeur: string };
      } catch (e) {
        if (e instanceof ErreurCoffre && e.raison === 'introuvable') return null;
        throw e;
      }
    },
    async audit(jeton, limite) {
      const x = (await (await appel('GET', `/audit?limite=${Math.floor(limite)}`, jeton)).json()) as { audit: LigneAudit[] };
      return x.audit;
    },
  };
}
