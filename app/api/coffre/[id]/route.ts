/**
 * Coffre d'organisation, un secret (VER-284). PUT : faire tourner (nouvelle valeur, jamais renvoyée). DELETE : supprimer.
 * Propriétaire ou administrateur seulement ; l'identifiant est toujours cherché DANS le tenant demandé.
 */
import { NextRequest, NextResponse } from 'next/server';

import { accesOrganisation, erreurCoffre } from '@/lib/coffre/acces';
import { portsParDefaut } from '@/lib/coffre/magasin-prisma';
import { supprimer, tourner } from '@/lib/coffre/service';
import { contexteUtilisateur } from '@/lib/ia/contexte';
import { refusSiCroisee } from '@/lib/ia/requete';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function PUT(req: NextRequest, { params }: Params) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const { id } = await params;
  const corps = (await req.json().catch(() => null)) as { tenant?: unknown; valeur?: unknown } | null;
  if (!corps || typeof corps.valeur !== 'string') return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const p = portsParDefaut();
  const a = await accesOrganisation(p.espaces, c.hubUserId, c.email, corps.tenant, true);
  if (a instanceof NextResponse) return a;
  try {
    const secret = await tourner(p, { tenantId: a.tenantId, id, valeur: corps.valeur, auteur: a.email });
    return NextResponse.json({ secret }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return erreurCoffre(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const { id } = await params;
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const p = portsParDefaut();
  const a = await accesOrganisation(p.espaces, c.hubUserId, c.email, req.nextUrl.searchParams.get('tenant'), true);
  if (a instanceof NextResponse) return a;
  try {
    const supprime = await supprimer(p, { tenantId: a.tenantId, id, auteur: a.email });
    if (!supprime) return NextResponse.json({ error: 'introuvable' }, { status: 404 });
    return NextResponse.json({ supprime: true });
  } catch (err) {
    return erreurCoffre(err);
  }
}
