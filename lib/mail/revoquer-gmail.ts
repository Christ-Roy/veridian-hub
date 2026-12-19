/**
 * Révoque chez Google le jeton du Mail Gateway d'un compte (déconnexion de Gmail, suppression du compte : VER-291). Au mieux, borné à 5 s :
 * Google lent ou absent ne bloque jamais la coupure, qui efface de toute façon le jeton chez nous.
 * Le jeton est scellé en base (VER-290) : c'est le clair, en mémoire, que Google révoque. Illisible : rien à révoquer.
 */
import { ouvrirJeton } from '@/lib/auth/jetons-comptes';

type Compte = { provider: string; providerAccountId: string; refresh_token: string | null };

/** Vrai si Google a confirmé (ou dit le jeton déjà invalide), faux sinon, null s'il n'y avait rien à révoquer. */
export async function revoquerGmail(compte: Compte, fetchImpl: typeof fetch = fetch): Promise<boolean | null> {
  let clair: string | null = null;
  try {
    clair = ouvrirJeton(compte, 'refresh_token', compte.refresh_token);
  } catch {
    console.warn(JSON.stringify({ tag: '[mail-oauth]', msg: 'revoke_skipped_unreadable_token' }));
  }
  if (!clair) return null;
  try {
    const r = await fetchImpl(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(clair)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(5000),
    });
    return r.ok || r.status === 400;
  } catch (err) {
    console.warn(JSON.stringify({ tag: '[mail-oauth]', msg: 'revoke_failed_continuing', error: err instanceof Error ? err.message : String(err) }));
    return false;
  }
}
