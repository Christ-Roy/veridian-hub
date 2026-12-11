/**
 * Coffre clients, écran et API de l'organisation (VER-284, docs/COFFRE.md). GET : la liste, sans valeur. POST : poser un
 * secret (le Worker chiffre ; la réponse ne porte que les métadonnées). Les droits se décident au jeton (jeton-coffre.ts).
 */
import { NextRequest, NextResponse } from 'next/server';

import { erreurCoffre, UUID } from '@/lib/coffre/acces';
import { portsParDefaut } from '@/lib/coffre/magasin-prisma';
import { lister, poser } from '@/lib/coffre/service';
import { contexteUtilisateur } from '@/lib/ia/contexte';
import { refusSiCroisee } from '@/lib/ia/requete';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const tenant = req.nextUrl.searchParams.get('tenant') ?? '';
  if (!UUID.test(tenant)) return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  try {
    return NextResponse.json({ secrets: await lister(portsParDefaut(), tenant, c.hubUserId) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return erreurCoffre(err);
  }
}

export async function POST(req: NextRequest) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const corps = (await req.json().catch(() => null)) as { tenant?: unknown; nom?: unknown; genre?: unknown; app?: unknown; valeur?: unknown } | null;
  if (!corps || typeof corps.nom !== 'string' || typeof corps.valeur !== 'string' || typeof corps.tenant !== 'string' || !UUID.test(corps.tenant)) {
    return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  }
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  try {
    const cree = await poser(portsParDefaut(), {
      tenantId: corps.tenant,
      hubUserId: c.hubUserId,
      nom: corps.nom,
      genre: corps.genre,
      app: typeof corps.app === 'string' ? corps.app : null,
      valeur: corps.valeur,
    });
    return NextResponse.json({ secret: cree }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return erreurCoffre(err);
  }
}
