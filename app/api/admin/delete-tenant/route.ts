import { NextRequest, NextResponse } from 'next/server';

import { resolveActor } from '@/lib/admin/audit-log';
import { supprimerCompte } from '@/lib/comptes/supprimer';
import { authenticateAdmin } from '@/lib/admin/authenticate';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * DELETE /api/admin/delete-tenant
 * Body: { email: string, confirm: true }
 *
 * Soft-deletes tenant rows for the given email and removes the Auth.js user
 * (cascade clears Account/Session via Prisma FK onDelete). Avant, déprovisionne les espaces du
 * compte dans chaque app (`lib/apps/deprovision.ts`) : sans ça, chaque suppression laissait des
 * orphelins chez Prospection, Notifuse et Twenty. Chaque issue est rendue dans `apps`.
 */
export async function DELETE(request: NextRequest) {
  const garde = await authenticateAdmin(request);
  if (!garde.ok) return garde.response;

  let body: { email?: string; confirm?: unknown; motif?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { email, confirm } = body;
  // Motif de la suppression, gardé à l'audit (09/11 : on ne savait plus qui avait supprimé, ni pourquoi).
  const motif = typeof body.motif === 'string' ? body.motif.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 200) : null;
  if (!email) {
    return NextResponse.json({ error: 'email required' }, { status: 400 });
  }
  if (confirm !== true) {
    return NextResponse.json(
      { error: 'Set confirm: true to proceed (destructive action)' },
      { status: 400 },
    );
  }

  // Find user (Auth.js)
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, supabaseUserId: true },
  });
  if (!user) {
    return NextResponse.json({ error: `User not found: ${email}` }, { status: 404 });
  }

  const s = await supprimerCompte({ user, email, motif, action: 'admin.tenant.delete', acteur: request.headers ? resolveActor(request.headers, null) : 'inconnu' });

  return NextResponse.json({
    ok: true,
    email,
    user_id: s.userId,
    actions: s.actions,
    apps: s.apps,
  });
}
