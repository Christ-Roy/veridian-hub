/**
 * Révocation d'une invitation inter-apps, avec sa trace d'audit. Seul appelant : la route de l'écran et l'outil de la porte
 * (`hub.invitation_revoquer`), pour que les deux fassent exactement la même chose.
 */
import type { PrismaClient } from '@prisma/client';

import { writeAuditLog } from '@/lib/admin/audit-log';

import { revokeCrossAppInvitation } from './revoke';

export async function revoquerInvitation(
  prisma: PrismaClient,
  d: { invitationId: string; inviterUserId: string; inviterEmail: string },
) {
  const result = await revokeCrossAppInvitation(prisma, { invitationId: d.invitationId, expectedInviterUserId: d.inviterUserId });
  if (!result.ok) return result;

  await writeAuditLog(prisma, {
    action: result.alreadyInactive ? 'invitation.cross_app.revoke.noop' : 'invitation.cross_app.revoke',
    actor: `user:${d.inviterEmail}`,
    targetType: 'user',
    targetId: d.inviterUserId,
    payload: {
      invitation_id: result.invitation.id,
      invitee_email: result.invitation.inviteeEmail,
      target_app: result.invitation.targetApp,
      target_workspace_id: result.invitation.targetWorkspaceId,
      already_inactive: result.alreadyInactive,
    },
  });

  return { ok: true as const, invitation: result.invitation, alreadyInactive: result.alreadyInactive };
}
