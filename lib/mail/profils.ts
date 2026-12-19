/**
 * Boîtes Gmail reliées pour l'envoi (VER-296/297, Robert 19/12 : « faire comme lemlist, connecter autant de profils d'envoi qu'on veut »).
 * Chaque boîte est un compte `gmail-envoi` : son adresse (vérifiée par Google), la personne qui l'a reliée (elle seule s'en sert et la
 * déconnecte) et l'organisation depuis laquelle elle l'a reliée. Limite de plan par organisation : freemium 5 boîtes, `provisionne_max`
 * illimité ; tenue ICI seulement (au consentement : `mail_status=limit_reached`). docs/CONTRAT-MAIL.md §4.1.
 */
import { prisma } from '@/lib/prisma';
import { estProvisionneMax } from '@/lib/plans/provisionne';
import { MAIL_PROVIDER } from './gmail-oauth';
import { plafondGmail } from './send-gmail';

export const LIMITE_PROFILS_FREEMIUM = 5;

/** Nombre de boîtes que l'organisation peut relier ; null = illimité. */
export async function limiteProfils(tenantId: string | null | undefined): Promise<number | null> {
  if (!tenantId) return LIMITE_PROFILS_FREEMIUM;
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { metadata: true } });
  return t && estProvisionneMax(t.metadata) ? null : LIMITE_PROFILS_FREEMIUM;
}

export const nombreDeProfils = (tenantId: string): Promise<number> =>
  prisma.account.count({ where: { provider: MAIL_PROVIDER, mailTenantId: tenantId, mailSendScope: { not: null } } });

/** Une boîte de plus dépasserait-elle la limite de l'organisation ? */
export async function limiteAtteinte(tenantId: string | null | undefined): Promise<boolean> {
  const limite = await limiteProfils(tenantId);
  if (limite === null) return false;
  return tenantId ? (await nombreDeProfils(tenantId)) >= limite : false;
}

export type CompteEnvoi = { email: string; type: 'gratuit' | 'workspace'; account_id: string; needs_reauth: boolean; plafond_jour: number };

export const typeDe = (email: string): 'gratuit' | 'workspace' => (/@(gmail|googlemail)\.com$/i.test(email) ? 'gratuit' : 'workspace');

/** Les boîtes que la personne a reliées pour l'envoi. */
export async function comptesDe(personneId: string): Promise<CompteEnvoi[]> {
  const comptes = await prisma.account.findMany({
    where: { userId: personneId, provider: MAIL_PROVIDER, mailSendScope: { not: null } },
    select: { id: true, mailAddress: true, mailSendNeedsReauth: true },
    orderBy: { id: 'asc' },
  });
  return comptes
    .filter((c): c is typeof c & { mailAddress: string } => Boolean(c.mailAddress))
    .map((c) => ({ email: c.mailAddress, type: typeDe(c.mailAddress), account_id: c.id, needs_reauth: c.mailSendNeedsReauth, plafond_jour: plafondGmail(c.mailAddress) }));
}
