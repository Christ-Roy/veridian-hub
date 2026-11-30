/**
 * « Débrancher et fermer » (VER-278, contrat infra 29/11) : l'utilisateur débranche son abonnement (le binaire se
 * déconnecte et son dossier est effacé dans l'atelier), puis l'atelier de l'espace se ferme (`POST /fermer`, il sort en 0 :
 * le Hub n'a pas le droit d'arrêter un job). Mêmes gardes que « Connecter Claude » ; audit `ia.revocation` et
 * `ia.atelier.fermer`.
 */
import { NextResponse, type NextRequest } from 'next/server';

import { writeAuditLog } from '@/lib/admin/audit-log';
import { appelerAtelier, FOURNISSEUR_ABONNEMENT, fermerAtelier, MOTEUR_ABONNEMENT } from '@/lib/ia/atelier';
import { espaceAtelier } from '@/lib/ia/atelier-espace';
import { contexteUtilisateur } from '@/lib/ia/contexte';
import { refusSiCroisee } from '@/lib/ia/requete';
import { prisma } from '@/lib/prisma';

import { connecterLimiter } from '@/lib/ia/atelier-limiteurs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const plafond = await connecterLimiter.enforce(c.hubUserId);
  if (!plafond.ok) return NextResponse.json({ error: 'trop_de_demandes' }, { status: 429 });
  const corps = (await req.json().catch(() => ({}))) as { tenant_id?: unknown } | null;
  const espace = await espaceAtelier(c, corps?.tenant_id);
  if (espace instanceof NextResponse) return espace;

  // Débrancher d'abord : la connexion de l'utilisateur ne doit pas survivre sur le volume après « fermer ».
  const fin = await appelerAtelier('/connexion/fin', { hubUserId: c.hubUserId }, { tenantId: espace.tenantId }).catch(() => null);
  const debranche = Boolean(fin?.ok);
  if (debranche) {
    await prisma.iaBranchement.deleteMany({ where: { hubUserId: c.hubUserId, fournisseur: FOURNISSEUR_ABONNEMENT } });
    await writeAuditLog(prisma, { action: 'ia.revocation', actor: c.email, targetType: 'ia_branchement', targetId: c.hubUserId, payload: { moteur: MOTEUR_ABONNEMENT } });
  }
  const ferme = await fermerAtelier(espace.tenantId);
  await writeAuditLog(prisma, { action: 'ia.atelier.fermer', actor: c.email, targetType: 'tenant', targetId: espace.tenantId, payload: { ferme, debranche } });
  // 503, jamais 502 : Cloudflare remplace un 502 de l'origine par sa propre page (le code n'arriverait pas à l'écran).
  if (!debranche && !ferme) return NextResponse.json({ error: 'atelier_injoignable', ferme, debranche }, { status: 503 });
  return NextResponse.json({ ferme, debranche, tenant_id: espace.tenantId });
}
