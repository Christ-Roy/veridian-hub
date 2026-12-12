/**
 * Révocation des sessions JWT du Hub. Un JWT ne se retire pas : on refuse ceux dont la connexion
 * réelle (`authAt`) précède `users.sessions_valid_after`, et ceux d'un compte supprimé. Jamais `iat` :
 * Auth.js le réécrit à chaque lecture de session, y compris dans le middleware, qui ne lit pas la
 * base. Un vieux cookie y gagnait un `iat` neuf et survivait à la révocation (mesuré le 07/11).
 * Fichier sans dépendance à `auth.ts`, qui l'importe.
 *
 * Une session précise se révoque aussi (12/12, faille mesurée par Analytics : après « Se déconnecter », un autre navigateur qui
 * avait copié le cookie du Hub y rentrait encore). Son identifiant (`sidDe`) se DÉRIVE de ce que le jeton porte depuis sa
 * connexion (compte, `authAt`, emprunt) : toutes les copies d'un même cookie partagent le même, une nouvelle connexion en a un
 * neuf, et les cookies d'avant ce correctif en ont un aussi. La déconnexion l'inscrit dans `sessions_revoquees`, lu ici.
 */

import { createHash } from 'node:crypto';

import type { PrismaClient } from '@prisma/client';

import { revoquerPoignees } from '@/lib/delegation/poignee';
import { deconnecterOidc } from '@/lib/oidc/deconnexion';

type Jeton = { uid?: unknown; authAt?: unknown; impersonated?: unknown; empruntId?: unknown; sid?: unknown };

/** Durée d'une session du Hub (glissante, un an) : au-delà, une révocation n'a plus rien à retenir. */
const UN_AN_MS = 366 * 24 * 3600 * 1000;

/**
 * Identifiant de session : le même pour toutes les copies d'un cookie, neuf à chaque connexion. `null` sans compte. Le `sid`
 * aléatoire posé à la connexion (auth.ts) d'abord ; sinon dérivé (cookies d'avant le 12/12, jetons encodés à la main).
 */
export function sidDe(token: Jeton): string | null {
  if (typeof token.uid !== 'string' || !token.uid) return null;
  if (typeof token.sid === 'string' && /^[\w-]{16,64}$/.test(token.sid)) return token.sid;
  const authAt = typeof token.authAt === 'number' ? token.authAt : 0;
  const emprunt = typeof token.empruntId === 'string' ? token.empruntId : '';
  return createHash('sha256').update(`veridian-hub/session/v1:${token.uid}:${authAt}:${emprunt}`).digest('hex').slice(0, 48);
}

/**
 * Révoque CETTE session (toutes les copies de son cookie), sans toucher aux autres sessions du compte. Rejouable. Purge au passage
 * les révocations devenues inutiles (session expirée de toute façon) : aucune tâche planifiée.
 */
export async function revoquerSession(prisma: Pick<PrismaClient, 'sessionRevoquee'>, token: Jeton): Promise<boolean> {
  const sid = sidDe(token);
  if (!sid) return false;
  const expireLe = new Date(Date.now() + UN_AN_MS);
  await prisma.sessionRevoquee.upsert({ where: { sid }, create: { sid, userId: token.uid as string, expireLe }, update: {} });
  await prisma.sessionRevoquee.deleteMany({ where: { expireLe: { lt: new Date() } } }).catch(() => undefined);
  return true;
}

export async function isSessionRevoked(
  prisma: Pick<PrismaClient, 'user' | 'sessionRevoquee'>,
  token: Jeton,
): Promise<boolean> {
  if (typeof token.uid !== 'string') return false;
  let row: { sessionsValidAfter: Date | null } | null;
  let revoquee: { sid: string } | null;
  try {
    const sid = sidDe(token);
    [row, revoquee] = await Promise.all([
      prisma.user.findUnique({ where: { id: token.uid }, select: { sessionsValidAfter: true } }),
      sid ? prisma.sessionRevoquee.findUnique({ where: { sid }, select: { sid: true } }) : Promise.resolve(null),
    ]);
  } catch (err) {
    // Base injoignable : le Hub ne sert de toute façon plus rien. On ne déconnecte personne
    // sur une panne passagère.
    console.error('[session-revocation] lecture impossible', err);
    return false;
  }
  if (!row) return true;
  // Cette session précise a été déconnectée : toutes les copies de son cookie tombent, emprunt compris.
  if (revoquee) return true;
  if (!row.sessionsValidAfter || token.impersonated === true) return false;
  // Jeton d'avant `authAt` : sa date réelle est inconnue, il tombe dès qu'une révocation existe.
  const authAt = typeof token.authAt === 'number' ? token.authAt : 0;
  return authAt < Math.floor(row.sessionsValidAfter.getTime() / 1000);
}

/**
 * Coupe toutes les sessions d'un compte, ici et dans les apps.
 *
 * Renvoie les apps qui n'ont PAS confirmé la coupure (`failed` ou `endpoint_missing`) : leur
 * session reste valable tant qu'elles ne l'ont pas reçue. `not_in_app` (l'app n'a pas ce
 * compte) et `not_configured` (app absente de cet environnement) ne sont pas des échecs. Sans
 * cet accusé, le Hub répondait « déconnecté » pendant que l'app gardait la session (D9).
 */
export async function revokeAllSessions(
  prisma: Pick<PrismaClient, 'user' | 'delegationGrant'>,
  user: { id: string; supabaseUserId: string | null },
): Promise<{ appsEnEchec: string[] }> {
  await prisma.user.update({
    where: { id: user.id },
    data: { sessionsValidAfter: new Date() },
  });
  if (!user.supabaseUserId) return { appsEnEchec: [] };
  // Aucune app n'agit plus en son nom : ses poignées de délégation meurent toutes (VER-245 b.2).
  // Un échec se dit comme celui d'une app, il n'empêche pas de couper les sessions.
  const delegation = await revoquerPoignees(prisma, { hubUserId: user.supabaseUserId }).then(() => null, (err) => (console.error('[session-revocation] poignées', err), 'delegation'));
  const { pushUserToApps } = await import('@/lib/identity/push-user');
  // Les sessions OIDC (tâche hub-oidc) tombent avec : sinon un jeton rafraîchi survivrait 30 jours. Son échec se dit comme une app.
  const [resultat, oidc] = await Promise.all([
    pushUserToApps({ hubUserId: user.supabaseUserId, revokeSessions: true }),
    deconnecterOidc(user.supabaseUserId, 'sessions_revoquees'),
  ]);
  const appsEnEchec = Object.entries(resultat)
    .filter(([, issue]) => issue === 'failed' || issue === 'endpoint_missing')
    .map(([app]) => app);
  if (oidc === 'echec') appsEnEchec.push('oidc');
  return { appsEnEchec: delegation ? [...appsEnEchec, delegation] : appsEnEchec };
}
