/**
 * Couper les sessions OIDC d'un compte (docs/OIDC-FOURNISSEUR.md, `POST /oidc-interne/deconnecter`). LE seul appel du Hub vers la
 * tâche `hub-oidc` pour ça : « se déconnecter partout », mot de passe changé ou réinitialisé, compte supprimé, suspension d'une
 * organisation, connexion obligatoire posée. `hub-oidc` détruit ses sessions et ses autorisations (plus de jeton rafraîchi), puis envoie
 * la déconnexion back-channel à chaque client qui en a une.
 *
 * Best effort : jamais de levée, jamais plus de 3 s. L'issue revient à l'appelant (`echec` se dit comme une app qui n'a pas suivi)
 * et se journalise (`[oidc][deconnexion]`, hub_user_id seulement, jamais l'adresse).
 * Adresse : `OIDC_INTERNE_URL` (rendue par le job, `http://127.0.0.1:3300`), sinon le port `oidc` que Nomad donne au groupe.
 */
import { signer } from './signature';

const DELAI_MS = 3_000;

export type MotifDeconnexion = 'sessions_revoquees' | 'compte_supprime' | 'suspension' | 'connexion_obligatoire';
/** `non_configure` : pas de tâche `hub-oidc` dans cet environnement (essais, poste local), ce n'est pas un échec. */
export type IssueDeconnexion = 'ok' | 'non_configure' | 'echec';

export function adresseInterne(env: NodeJS.ProcessEnv = process.env): string | null {
  // Écrite en toutes lettres pour le contrat des variables du job (__tests__/contrat/variables-job.test.ts) : le job doit la rendre.
  const url = env === process.env ? process.env.OIDC_INTERNE_URL : env.OIDC_INTERNE_URL;
  if (url) return url.replace(/\/+$/, '');
  // Nomad donne `NOMAD_PORT_<étiquette>` à chaque tâche du groupe (réseau bridge) : même groupe, même boucle locale.
  const port = env['NOMAD_PORT_oidc'];
  return port && /^\d{1,5}$/.test(port) ? `http://127.0.0.1:${port}` : null;
}

export async function deconnecterOidc(
  hubUserId: string | null | undefined,
  motif: MotifDeconnexion,
  deps: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch } = {},
): Promise<IssueDeconnexion> {
  const env = deps.env ?? process.env;
  const base = adresseInterne(env);
  if (!hubUserId || !base) return 'non_configure';
  let issue: IssueDeconnexion = 'echec';
  let detail: string | undefined;
  try {
    const corps = JSON.stringify({ hub_user_id: hubUserId });
    const res = await (deps.fetchImpl ?? fetch)(`${base}/oidc-interne/deconnecter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...signer(corps, Date.now(), env) },
      body: corps,
      signal: AbortSignal.timeout(DELAI_MS),
    });
    if (res.ok) issue = 'ok';
    else detail = `http_${res.status}`;
  } catch (err) {
    detail = err instanceof Error ? err.name : 'erreur';
  }
  console.log(JSON.stringify({ tag: '[oidc][deconnexion]', level: issue === 'ok' ? 'info' : 'warn', hub_user_id: hubUserId, motif, issue, ...(detail ? { detail } : {}), ts: new Date().toISOString() }));
  return issue;
}
