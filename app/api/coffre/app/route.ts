/**
 * Coffre clients, pour une app signée (VER-284, §6.1). POST { tenant } signé par l'app (`x-veridian-app`, horodatage,
 * HMAC du secret de cette app). Réponse : un jeton de lecture de 5 minutes, pour l'app seule, et l'adresse du Worker où
 * lire. La valeur ne transite PLUS par le Hub : l'app la lit directement au Worker avec ce jeton.
 */
import { NextRequest, NextResponse } from 'next/server';

import { erreurCoffre, UUID } from '@/lib/coffre/acces';
import { portsParDefaut } from '@/lib/coffre/magasin-prisma';
import { jetonPourApp } from '@/lib/coffre/service';
import { verifierAppelSigne } from '@/lib/fournisseurs/appel-signe';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const rendre = (j: unknown, status = 200) => NextResponse.json(j, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: NextRequest) {
  const corps = await req.text();
  if (corps.length > 2_000) return rendre({ error: 'requete_invalide' }, 400);
  const v = verifierAppelSigne(req.headers, corps);
  if (!v.ok) return rendre({ error: v.raison }, v.statut);
  let brut: { tenant?: unknown } | null = null;
  try {
    brut = JSON.parse(corps);
  } catch {
    /* refusé juste après */
  }
  if (!brut || typeof brut.tenant !== 'string' || !UUID.test(brut.tenant)) return rendre({ error: 'requete_invalide' }, 400);
  try {
    const j = await jetonPourApp(portsParDefaut(), { tenantId: brut.tenant, app: v.app });
    return rendre({ jeton: j.jeton, expire_le: j.expireLe, lecture: `${process.env.COFFRE_WORKER_URL ?? ''}/secrets/valeur` });
  } catch (err) {
    return erreurCoffre(err);
  }
}
