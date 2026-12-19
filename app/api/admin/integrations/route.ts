/**
 * POST /api/admin/integrations : la page d'administration « Intégrations » (provisoire, 08/12). Session d'administrateur seule, jamais la clé, même
 * origine. Elle n'agit que sur les espaces dont l'administrateur est propriétaire : c'est un banc d'essai de ses propres comptes, pas une entrée chez
 * un client.
 *  - `{ action: 'connecter', fournisseur, tenantId, usages }` → `{ url }` : la fenêtre de consentement du fournisseur, retour sur la page ;
 *  - `{ action: 'essai', fournisseur, tenantId, essai }` → le résultat lisible et les appels chronométrés (jamais un jeton) ;
 *  - `{ action: 'deconnecter', fournisseur, tenantId }` → la connexion de l'espace est effacée (le jeton gardé avec elle).
 * La cible reste que le CRM et Notifuse montrent eux-mêmes « Connecter » (route signée `consentement`) : cette page ne remplace rien.
 */
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';

import { authenticateAdmin } from '@/lib/admin/authenticate';
import { writeAuditLog } from '@/lib/admin/audit-log';
import { demarrer, ErreurFournisseur } from '@/lib/fournisseurs/connexion';
import { essai, lancerEssai } from '@/lib/fournisseurs/essais';
import { APP_ADMIN, fournisseur } from '@/lib/fournisseurs/registre';
import { getHubBaseUrl } from '@/lib/mail/oauth-cookies';
import { couperFournisseur } from '@/lib/fournisseurs/couper';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.discriminatedUnion('action', [
  z.object({ action: z.literal('connecter'), fournisseur: z.string().max(30), tenantId: z.string().uuid(), usages: z.array(z.string().max(40)).min(1).max(8) }),
  z.object({ action: z.literal('essai'), fournisseur: z.string().max(30), tenantId: z.string().uuid(), essai: z.string().max(40) }),
  z.object({ action: z.literal('deconnecter'), fournisseur: z.string().max(30), tenantId: z.string().uuid() }),
]);
const sans = { 'cache-control': 'no-store' };
const refus = (status: number, error: string) => NextResponse.json({ error }, { status, headers: sans });

export async function POST(request: NextRequest) {
  const base = getHubBaseUrl(request.url);
  if (request.headers.get('origin') !== base.origin) return refus(403, 'forbidden_origin');
  const garde = await authenticateAdmin(request, { sessionSeule: true });
  if (!garde.ok) return garde.response;
  const admin = garde.admin;
  if (!admin) return refus(403, 'forbidden');

  const p = Corps.safeParse(await request.json().catch(() => null));
  if (!p.success) return refus(400, 'corps_invalide');
  const f = fournisseur(p.data.fournisseur);
  if (!f) return refus(404, 'fournisseur_inconnu');
  // Ses espaces seulement, vivants.
  const t = await prisma.tenant.findFirst({ where: { id: p.data.tenantId, userId: admin.hubUserId, deletedAt: null }, select: { id: true } });
  if (!t) return refus(403, 'espace_non_proprietaire');
  const acteur = `admin:${admin.email}`;

  if (p.data.action === 'connecter') {
    const demandes = p.data.usages.filter((u) => !(f.enAttente ?? []).includes(u));
    const retour = new URL('/dashboard/admin/integrations', base);
    retour.searchParams.set('espace', t.id);
    try {
      const url = demarrer({ f, tenantId: t.id, app: APP_ADMIN, usages: demandes, retour: retour.href, base });
      return NextResponse.json({ url }, { headers: sans });
    } catch (err) {
      if (err instanceof ErreurFournisseur) return refus(err.statut, err.raison);
      throw err;
    }
  }

  if (p.data.action === 'essai') {
    const e = essai(f.cle, p.data.essai);
    if (!e) return refus(404, 'essai_inconnu');
    const r = await lancerEssai({ f, e, tenantId: t.id, acteur, db: prisma });
    return NextResponse.json(r, { headers: sans });
  }

  // VER-291 : révoqué chez le fournisseur quand il le permet, ligne et secret du coffre effacés (avant : la ligne seule).
  const n = await couperFournisseur(prisma, t.id, f.cle);
  await writeAuditLog(prisma, { action: 'fournisseur.deconnecte', actor: acteur, targetType: 'tenant', targetId: t.id, payload: { fournisseur: f.cle, ...n } });
  return NextResponse.json(n, { headers: sans });
}
