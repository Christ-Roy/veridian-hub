/**
 * Coffre d'organisation, un secret (VER-284). PUT : faire tourner (nouvelle valeur, jamais renvoyée). DELETE : supprimer.
 * Propriétaire ou administrateur seulement ; l'identifiant est toujours cherché DANS le tenant demandé.
 */
import { NextRequest, NextResponse } from 'next/server';

import { accesOrganisation, erreurCoffre } from '@/lib/coffre/acces';
import { supprimer, tourner } from '@/lib/coffre/service';
import { refusSiCroisee } from '@/lib/ia/requete';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const { id } = await params;
  const corps = (await req.json().catch(() => null)) as { tenant?: unknown; valeur?: unknown } | null;
  if (!corps || typeof corps.valeur !== 'string') return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  const a = await accesOrganisation(corps.tenant, true);
  if (a instanceof NextResponse) return a;
  try {
    const secret = await tourner(prisma, { tenantId: a.tenantId, id, valeur: corps.valeur, auteur: a.email });
    return NextResponse.json({ secret }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return erreurCoffre(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const { id } = await params;
  const a = await accesOrganisation(req.nextUrl.searchParams.get('tenant'), true);
  if (a instanceof NextResponse) return a;
  try {
    const supprime = await supprimer(prisma, { tenantId: a.tenantId, id, auteur: a.email });
    if (!supprime) return NextResponse.json({ error: 'introuvable' }, { status: 404 });
    return NextResponse.json({ supprime: true });
  } catch (err) {
    return erreurCoffre(err);
  }
}
