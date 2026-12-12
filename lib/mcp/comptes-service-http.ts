/**
 * Garde des routes des comptes de service (VER-283) : session Hub vivante, adresse prouvée, hors impersonation et hors session fédérée.
 * Compte d'organisation : propriétaire ou admin de l'organisation (roleAuHub). Compte plateforme : administrateur de plateforme seulement.
 */
import { NextResponse, type NextRequest } from 'next/server';

import { auth } from '@/auth';
import { isPlatformAdminId } from '@/lib/admin/liste-admins';
import { isEmailProvenForSession } from '@/lib/auth/email-proof';
import { getCurrentUser, userUuid } from '@/lib/auth/get-user';
import { isImpersonatedSession } from '@/lib/auth/impersonation';
import { roleAuHub } from '@/lib/delegation/interrupteur';
import { getHubBaseUrl } from '@/lib/mail/oauth-cookies';
import { prisma } from '@/lib/prisma';

export type Garde =
  | { ok: true; moi: string; userId: string; admin: boolean }
  | { ok: false; response: NextResponse };

const refus = (status: number, error: string) => ({ ok: false as const, response: NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } }) });

/** Session, origine (écriture seulement), adresse prouvée. Rôle vérifié ensuite par `gardeOrganisation` ou `gardePlateforme`. */
export async function gardeSession(request: NextRequest, ecriture: boolean): Promise<Garde> {
  if (ecriture && request.headers.get('origin') !== getHubBaseUrl(request.url).origin) return refus(403, 'forbidden_origin');
  const user = await getCurrentUser();
  const session = await auth();
  if (!user?.supabaseUserId || !session?.user) return refus(401, 'non_connecte');
  if (isImpersonatedSession(session) || session.user.federe === true) return refus(403, 'forbidden');
  if (!(await isEmailProvenForSession(user.id))) return refus(403, 'adresse_non_prouvee');
  const moi = userUuid(user);
  return { ok: true, moi, userId: user.id, admin: isPlatformAdminId(moi) };
}

/** Propriétaire ou admin de l'organisation `tenantId`. */
export async function gardeOrganisation(garde: Extract<Garde, { ok: true }>, tenantId: string): Promise<Garde> {
  const role = await roleAuHub(prisma, tenantId, garde.moi);
  if (role !== 'owner' && role !== 'admin') return refus(403, 'proprietaire_ou_admin_seul');
  return garde;
}

/** Administrateur de plateforme seulement (comptes plateforme). */
export function gardePlateforme(garde: Extract<Garde, { ok: true }>): Garde {
  return garde.admin ? garde : refus(403, 'administrateur_plateforme_seul');
}
