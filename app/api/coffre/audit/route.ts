/**
 * Journal du coffre clients, pour l'écran (VER-284). GET ?tenant=&limite= : propriétaire ou admin seulement (jeton de
 * gestion émis par le Hub après vérification du rôle). Le journal ne porte jamais de valeur.
 */
import { NextRequest, NextResponse } from 'next/server';

import { erreurCoffre, UUID } from '@/lib/coffre/acces';
import { portsParDefaut } from '@/lib/coffre/magasin-prisma';
import { auditer } from '@/lib/coffre/service';
import { contexteUtilisateur } from '@/lib/ia/contexte';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const tenant = req.nextUrl.searchParams.get('tenant') ?? '';
  if (!UUID.test(tenant)) return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  const brut = Number(req.nextUrl.searchParams.get('limite') ?? '100');
  const limite = Number.isFinite(brut) ? Math.min(Math.max(Math.floor(brut), 1), 500) : 100;
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  try {
    return NextResponse.json({ audit: await auditer(portsParDefaut(), { tenantId: tenant, hubUserId: c.hubUserId, limite }) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return erreurCoffre(err);
  }
}
