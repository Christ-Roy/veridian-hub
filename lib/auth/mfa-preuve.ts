/**
 * Preuve MFA (VER-298, 3.3.1). Une session d'administrateur porte `mfaAt` : la date de la dernière preuve par code.
 * Elle se pose à la connexion par mot de passe (`/api/auth/mfa/verify`) et, pour une session ouverte autrement
 * (Google, fournisseur d'une organisation déjà doté de la MFA), en un geste par `/api/auth/mfa/prouver/valider`.
 * Une preuve refait aussi `authAt` : le code vient d'être saisi, c'est une vraie connexion récente.
 */
import { NextResponse } from 'next/server';

export const LIEN_MFA_REGLAGES = '/dashboard/settings/security';

/** Refus commun aux gestes de preuve : pas d'emprunt (le client n'est pas la personne), pas de fournisseur d'organisation (il ne prouve pas la personne). */
export function refusPreuveMfa(session: { user?: { impersonated?: boolean; federe?: boolean } | null; impersonated?: boolean } | null): NextResponse | null {
  if (session?.impersonated === true || session?.user?.impersonated === true) {
    return NextResponse.json({ error: 'impersonation_interdite', message: "Cette action n'est pas permise pendant une session d'assistance." }, { status: 403 });
  }
  if (session?.user?.federe === true) {
    return NextResponse.json({ error: 'session_federee', message: 'Confirmez votre compte avec votre propre connexion, pas par votre organisation.' }, { status: 403 });
  }
  return null;
}

/** Le jeton après une preuve : même session (même `sid`), date de connexion et date de preuve à maintenant. */
export function tokenAvecPreuve<T extends { authAt?: number; mfaAt?: number }>(token: T, nowS: number): T {
  return { ...token, authAt: nowS, mfaAt: nowS };
}
