/**
 * Diffusion du nom d'une personne (15/12) : aux apps, puis au document de chaque organisation où elle figure. Même geste pour
 * l'écran du profil (app/api/account/profile) et pour la porte MCP (hub.nom_modifier), sans attendre la réponse.
 */
import { pushUserToApps } from '@/lib/identity/push-user';
import { suivreOrganisationsDe } from '@/lib/organisations/emission';
import { prisma } from '@/lib/prisma';

export function diffuserNom(hubUserId: string, name: string): void {
  void pushUserToApps({ hubUserId, name })
    .catch(() => undefined)
    .then(() => suivreOrganisationsDe(prisma, hubUserId))
    .catch(() => undefined);
}
