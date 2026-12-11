/**
 * Coffre clients, un secret (VER-284). PUT : faire tourner (nouvelle valeur, jamais renvoyée). DELETE : supprimer.
 * Propriétaire ou admin seulement : le refus vient de l'émission du jeton, pas d'ici.
 */
import { NextRequest, NextResponse } from 'next/server';

import { erreurCoffre, UUID } from '@/lib/coffre/acces';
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
  if (!corps || typeof corps.valeur !== 'string' || typeof corps.tenant !== 'string' || !UUID.test(corps.tenant) || !UUID.test(id)) {
    return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  }
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  try {
    const secret = await tourner(portsParDefaut(), { tenantId: corps.tenant, hubUserId: c.hubUserId, id, valeur: corps.valeur });
    return NextResponse.json({ secret }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return erreurCoffre(err);
  }
}

export async function DELETE(req: NextRequest, { params }: Params) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const { id } = await params;
  const tenant = req.nextUrl.searchParams.get('tenant') ?? '';
  if (!UUID.test(tenant) || !UUID.test(id)) return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  try {
    const ok = await supprimer(portsParDefaut(), { tenantId: tenant, hubUserId: c.hubUserId, id });
    if (!ok) return NextResponse.json({ error: 'introuvable' }, { status: 404 });
    return NextResponse.json({ supprime: true });
  } catch (err) {
    return erreurCoffre(err);
  }
}
