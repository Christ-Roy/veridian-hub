/**
 * Client de l'interface interne du Hub (docs/OIDC-FOURNISSEUR.md, « Interface », figée) : la tâche hub-oidc ne recopie aucune
 * règle d'identité, elle demande le verdict à Next sur le réseau du groupe (http://127.0.0.1:3000, jamais Traefik).
 *
 * Fermé par défaut : une réponse non 200, un corps illisible ou incomplet, un délai dépassé donnent `indisponible`, jamais un
 * compte. Les deux états utiles sont `connecte` (avec le compte) et `pas_connecte`.
 */
import { signer } from './cles.mjs';

const DELAI_MS = 3_000;

const chaine = (v) => typeof v === 'string' && v.length > 0;

/** Le compte tel que la tâche l'utilise, ou null si la réponse ne respecte pas le contrat. */
export function lireCompte(j) {
  if (!j || typeof j !== 'object' || !chaine(j.hub_user_id) || typeof j.email !== 'string' || typeof j.email_verified !== 'boolean') return null;
  const orgs = Array.isArray(j.orgs) ? j.orgs : null;
  // `role` facultatif (12/12) : un membre est listé même quand la porte du rôle (ROLE_PORTE) de son organisation est fermée.
  if (!orgs || !orgs.every((o) => o && chaine(o.id) && typeof o.nom === 'string' && (o.role === undefined || ['owner', 'admin', 'member'].includes(o.role)))) return null;
  const authTime = Number.isSafeInteger(j.auth_time) && j.auth_time > 0 ? j.auth_time : null;
  const amr = Array.isArray(j.amr) && j.amr.every(chaine) ? j.amr : [];
  return {
    hub_user_id: j.hub_user_id,
    email: j.email,
    email_verified: j.email_verified,
    nom: typeof j.nom === 'string' ? j.nom : '',
    auth_time: authTime,
    amr,
    orgs: orgs.map((o) => ({ id: o.id, nom: o.nom, ...(o.role ? { role: o.role } : {}) })),
  };
}

export function creerClientHub({ base, cle, fetchImpl = fetch, journal = console }) {
  async function appeler(chemin, corpsObjet, entetes = {}) {
    const corps = JSON.stringify(corpsObjet);
    try {
      const r = await fetchImpl(`${base}${chemin}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...entetes, ...signer(cle, corps) },
        body: corps,
        redirect: 'manual',
        signal: AbortSignal.timeout(DELAI_MS),
      });
      if (r.status !== 200) {
        journal.warn(`[oidc][hub] ${chemin} : ${r.status}, refus`);
        await r.body?.cancel().catch(() => {});
        return { etat: 'indisponible' };
      }
      const j = await r.json().catch(() => null);
      if (j?.connecte === false) return { etat: 'pas_connecte' };
      if (j?.connecte !== true) return { etat: 'indisponible' };
      const compte = lireCompte(j);
      if (!compte) {
        journal.warn(`[oidc][hub] ${chemin} : réponse hors contrat, refus`);
        return { etat: 'indisponible' };
      }
      return { etat: 'connecte', compte };
    } catch (e) {
      journal.warn(`[oidc][hub] ${chemin} : ${e?.name ?? 'erreur'}, refus`);
      return { etat: 'indisponible' };
    }
  }

  return {
    /** Verdict de la session du navigateur (cookie tel quel). */
    session: (cookie, clientId) => appeler('/api/oidc/interne/session', { client_id: clientId }, cookie ? { cookie } : {}),
    /** Fin de session depuis une app : le Hub révoque CÔTÉ SERVEUR la session de ce navigateur (cookie tel quel). */
    finSession: (cookie) => appeler('/api/oidc/interne/fin-session', {}, cookie ? { cookie } : {}),
    /** Le compte hors navigateur (jeton rafraîchi, userinfo). */
    compte: (hubUserId) => appeler('/api/oidc/interne/compte', { hub_user_id: hubUserId }),
  };
}
