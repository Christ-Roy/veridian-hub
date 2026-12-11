/**
 * Coffre d'organisation, lecture par une app (VER-284, §6.1). POST { tenant, nom }, signé par l'app (`x-veridian-app`,
 * horodatage, HMAC du secret de cette app). L'app ne lit que ses propres secrets (champ `app` du secret) dans le tenant
 * désigné. Réponse no-store, jamais journalisée.
 */
import { NextRequest, NextResponse } from 'next/server';

import { verifierAppelSigne } from '@/lib/fournisseurs/appel-signe';
import { UUID, erreurCoffre } from '@/lib/coffre/acces';
import { portsParDefaut } from '@/lib/coffre/magasin-prisma';
import { lireParApp } from '@/lib/coffre/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const NOM = /^[A-Za-zÀ-ÖØ-öø-ÿ0-9][A-Za-zÀ-ÖØ-öø-ÿ0-9 ._-]{1,79}$/;
const rendre = (j: unknown, status = 200) => NextResponse.json(j, { status, headers: { 'Cache-Control': 'no-store' } });

export async function POST(req: NextRequest) {
  const corps = await req.text();
  if (corps.length > 2_000) return rendre({ error: 'requete_invalide' }, 400);
  const v = verifierAppelSigne(req.headers, corps);
  if (!v.ok) return rendre({ error: v.raison }, v.statut);
  let brut: { tenant?: unknown; nom?: unknown } | null = null;
  try {
    brut = JSON.parse(corps);
  } catch {
    /* refusé juste après */
  }
  if (!brut || typeof brut.tenant !== 'string' || !UUID.test(brut.tenant) || typeof brut.nom !== 'string' || !NOM.test(brut.nom)) {
    return rendre({ error: 'requete_invalide' }, 400);
  }
  try {
    const valeur = await lireParApp(portsParDefaut(), { tenantId: brut.tenant, app: v.app, nom: brut.nom });
    if (valeur === null) return rendre({ error: 'introuvable' }, 404);
    return rendre({ valeur });
  } catch (err) {
    return erreurCoffre(err);
  }
}
