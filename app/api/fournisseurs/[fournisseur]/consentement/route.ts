/**
 * POST /api/fournisseurs/[fournisseur]/consentement : une app (signée, serveur à serveur) demande l'adresse de consentement d'un espace.
 * Réponse : `{ url }`. L'app y envoie la personne ; elle ne voit que la fenêtre du fournisseur. Aucune session Hub.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { verifierAppelSigne } from '@/lib/fournisseurs/appel-signe';
import { appAutorisee, demarrer, ErreurFournisseur } from '@/lib/fournisseurs/connexion';
import { fournisseur, retourAutorise, usagesPermis } from '@/lib/fournisseurs/registre';
import { getHubBaseUrl } from '@/lib/mail/oauth-cookies';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({ tenantId: z.string().uuid(), retour: z.string().max(500), usages: z.array(z.string().max(40)).min(1).max(6) });

export async function POST(request: NextRequest, { params }: { params: Promise<{ fournisseur: string }> }) {
  const { fournisseur: cle } = await params;
  const f = fournisseur(cle);
  if (!f) return NextResponse.json({ error: 'fournisseur_inconnu' }, { status: 404 });

  const corps = await request.text();
  const appel = verifierAppelSigne(request.headers, corps);
  if (!appel.ok) return NextResponse.json({ error: appel.raison }, { status: appel.statut });

  let brut: unknown = null;
  try {
    brut = JSON.parse(corps);
  } catch {
    brut = null;
  }
  const p = Corps.safeParse(brut);
  if (!p.success) return NextResponse.json({ error: 'corps_invalide' }, { status: 400 });

  const retour = retourAutorise(p.data.retour);
  if (!retour) return NextResponse.json({ error: 'retour_refuse' }, { status: 400 });
  if (!usagesPermis(appel.app, p.data.usages)) return NextResponse.json({ error: 'usage_non_permis' }, { status: 403 });
  if (!(await appAutorisee(prisma, p.data.tenantId, appel.appKey))) return NextResponse.json({ error: 'app_non_autorisee' }, { status: 403 });

  try {
    const url = demarrer({ f, tenantId: p.data.tenantId, app: appel.app, usages: p.data.usages, retour, base: getHubBaseUrl(request.url) });
    return NextResponse.json({ url }, { headers: { 'cache-control': 'no-store' } });
  } catch (err) {
    if (err instanceof ErreurFournisseur) return NextResponse.json({ error: err.raison }, { status: err.statut });
    throw err;
  }
}
