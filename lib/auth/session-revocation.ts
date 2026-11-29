/**
 * Révocation des sessions JWT du Hub. Un JWT ne se retire pas : on refuse ceux dont la connexion
 * réelle (`authAt`) précède `users.sessions_valid_after`, et ceux d'un compte supprimé. Jamais `iat` :
 * Auth.js le réécrit à chaque lecture de session, y compris dans le middleware, qui ne lit pas la
 * base. Un vieux cookie y gagnait un `iat` neuf et survivait à la révocation (mesuré le 07/11).
 * Fichier sans dépendance à `auth.ts`, qui l'importe.
 */

import type { PrismaClient } from '@prisma/client';

import { revoquerPoignees } from '@/lib/delegation/poignee';
import { deconnecterOidc } from '@/lib/oidc/deconnexion';

type Jeton = { uid?: unknown; authAt?: unknown; impersonated?: unknown };

export async function isSessionRevoked(
  prisma: Pick<PrismaClient, 'user'>,
  token: Jeton,
): Promise<boolean> {
  if (typeof token.uid !== 'string') return false;
  let row: { sessionsValidAfter: Date | null } | null;
  try {
    row = await prisma.user.findUnique({
      where: { id: token.uid },
      select: { sessionsValidAfter: true },
    });
  } catch (err) {
    // Base injoignable : le Hub ne sert de toute façon plus rien. On ne déconnecte personne
    // sur une panne passagère.
    console.error('[session-revocation] lecture impossible', err);
    return false;
  }
  if (!row) return true;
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
