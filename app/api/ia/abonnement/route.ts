/**
 * « Mon IA », moteur `claude-code-abonnement` : brancher son abonnement Claude (docs/MON-IA.md).
 * Le client se connecte lui-même chez Anthropic : le Hub ne fait que relayer l'adresse de connexion et le code
 * qu'Anthropic lui affiche, tapé tel quel dans le binaire de l'atelier. Aucun jeton ne passe par le Hub.
 * L'atelier de l'espace naît du clic « Connecter Claude » (`/api/ia/atelier/connecter`, VER-278) ; sans atelier vivant : 403.
 */
import { NextResponse, type NextRequest } from 'next/server';

import { writeAuditLog } from '@/lib/admin/audit-log';
import { appelerAtelier, atelierOuvertPourTenant, FOURNISSEUR_ABONNEMENT, MOTEUR_ABONNEMENT } from '@/lib/ia/atelier';
import { espaceAtelier } from '@/lib/ia/atelier-espace';
import { contexteUtilisateur } from '@/lib/ia/contexte';
import { refusSiCroisee } from '@/lib/ia/requete';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ACTIONS = { debut: '/connexion/debut', code: '/connexion/code', statut: '/connexion/statut', fin: '/connexion/fin', approbation: '/approbation' } as const;

export async function POST(req: NextRequest) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const corps = (await req.json().catch(() => null)) as { action?: string; code?: unknown; id?: unknown; ok?: unknown; tenant_id?: unknown } | null;
  // La connexion vit dans l'atelier de l'espace (un atelier par tenant, décision A), dont l'utilisateur est membre.
  const espace = await espaceAtelier(c, corps?.tenant_id);
  if (espace instanceof NextResponse) return espace;
  const tenantId = espace.tenantId;
  if (!(await atelierOuvertPourTenant(prisma as never, tenantId))) return NextResponse.json({ error: 'abonnement_ferme' }, { status: 403 });
  const action = corps?.action as keyof typeof ACTIONS | undefined;
  if (!action || !(action in ACTIONS)) return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });

  const charge: Record<string, unknown> = { hubUserId: c.hubUserId };
  if (action === 'code') charge.code = corps?.code;
  if (action === 'approbation') Object.assign(charge, { id: corps?.id, ok: corps?.ok === true });

  // Un échec réseau vers l'atelier se dit : quelle copie du Hub, quel atelier, quelle cause (30/11 : 1 naissance sur 3 sans
  // aucune connexion reçue par l'atelier, et rien au journal du Hub pour dire pourquoi).
  const r = await appelerAtelier(ACTIONS[action], charge, { tenantId }).catch((e: unknown) => {
    const cause = e instanceof Error ? ((e.cause as { code?: string } | undefined)?.code ?? e.message) : 'erreur';
    console.error(JSON.stringify({ tag: '[ia][atelier] injoignable', action, t8: tenantId.slice(0, 8), cause: String(cause).slice(0, 120), alloc: (process.env.NOMAD_ALLOC_ID ?? '').slice(0, 8) || null }));
    return null;
  });
  if (!r) return NextResponse.json({ error: 'atelier_injoignable' }, { status: 502 });
  const j = (await r.json().catch(() => ({}))) as { connecte?: boolean; email?: string | null; abonnement?: string | null; url?: string; error?: string };

  // Le branchement n'existe au Hub que si le binaire dit le client connecté ; jamais de jeton ici.
  if ((action === 'code' || action === 'statut') && r.ok && j.connecte) {
    await prisma.iaBranchement.upsert({
      where: { hubUserId_fournisseur: { hubUserId: c.hubUserId, fournisseur: FOURNISSEUR_ABONNEMENT } },
      create: { hubUserId: c.hubUserId, fournisseur: FOURNISSEUR_ABONNEMENT, moteur: MOTEUR_ABONNEMENT, modele: j.abonnement ?? 'abonnement', cleScellee: '', cleEmpreinte: '', cleFin: '' },
      update: { modele: j.abonnement ?? 'abonnement' },
    });
    if (action === 'code') {
      await writeAuditLog(prisma, { action: 'ia.branchement', actor: c.email, targetType: 'ia_branchement', targetId: c.hubUserId, payload: { moteur: MOTEUR_ABONNEMENT } });
    }
  }
  if (action === 'fin' && r.ok) {
    await prisma.iaBranchement.deleteMany({ where: { hubUserId: c.hubUserId, fournisseur: FOURNISSEUR_ABONNEMENT } });
    await writeAuditLog(prisma, { action: 'ia.revocation', actor: c.email, targetType: 'ia_branchement', targetId: c.hubUserId, payload: { moteur: MOTEUR_ABONNEMENT } });
  }
  return NextResponse.json(j, { status: r.status });
}
