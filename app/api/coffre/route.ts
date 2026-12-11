/**
 * Coffre d'organisation (VER-284, docs/COFFRE.md). GET : la liste, sans aucune valeur. POST : poser un secret, sa
 * valeur n'est jamais renvoyée (la réponse ne porte que les métadonnées).
 */
import { NextRequest, NextResponse } from 'next/server';

import { accesOrganisation, erreurCoffre } from '@/lib/coffre/acces';
import { portsParDefaut } from '@/lib/coffre/magasin-prisma';
import { lister, poser } from '@/lib/coffre/service';
import { contexteUtilisateur } from '@/lib/ia/contexte';
import { refusSiCroisee } from '@/lib/ia/requete';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const p = portsParDefaut();
  const a = await accesOrganisation(p.espaces, c.hubUserId, c.email, req.nextUrl.searchParams.get('tenant'), false);
  if (a instanceof NextResponse) return a;
  return NextResponse.json({ secrets: await lister(p, a.tenantId), role: a.role }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const corps = (await req.json().catch(() => null)) as { tenant?: unknown; nom?: unknown; genre?: unknown; app?: unknown; valeur?: unknown } | null;
  if (!corps || typeof corps.nom !== 'string' || typeof corps.valeur !== 'string') return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const p = portsParDefaut();
  const a = await accesOrganisation(p.espaces, c.hubUserId, c.email, corps.tenant, true);
  if (a instanceof NextResponse) return a;
  try {
    const secret = await poser(p, {
      tenantId: a.tenantId,
      nom: corps.nom,
      genre: corps.genre,
      app: typeof corps.app === 'string' ? corps.app : null,
      valeur: corps.valeur,
      auteur: a.email,
    });
    return NextResponse.json({ secret }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return erreurCoffre(err);
  }
}
