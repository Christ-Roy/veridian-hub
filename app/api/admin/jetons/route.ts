/**
 * Jetons OAuth au repos (VER-290, docs/JETONS-AU-REPOS.md). Admin seulement. `hub jetons etat|tourner`.
 * GET  : ce qui reste en clair et sous quelle clé est scellé le reste (comptes et fournisseur OIDC). Aucune valeur n'est lue ni rendue.
 * POST : rechiffre les jetons des comptes sous la clé en tête du trousseau (conversion, rotation). Ceux du fournisseur OIDC le sont par la
 *        tâche hub-oidc elle-même, à son démarrage puis chaque heure.
 */
import { NextResponse, type NextRequest } from 'next/server';

import { authenticateAdmin } from '@/lib/admin/authenticate';
import { etatJetons, rechiffrerComptes, TrousseauAbsent } from '@/lib/auth/jetons-comptes';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const indisponible = (e: unknown) =>
  e instanceof TrousseauAbsent ? NextResponse.json({ erreur: 'trousseau_absent', detail: 'JETONS_CLES absente du job' }, { status: 503 }) : null;

export async function GET(req: NextRequest) {
  const garde = await authenticateAdmin(req);
  if (!garde.ok) return garde.response;
  try {
    return NextResponse.json(await etatJetons(prisma));
  } catch (e) {
    const r = indisponible(e);
    if (r) return r;
    throw e;
  }
}

export async function POST(req: NextRequest) {
  const garde = await authenticateAdmin(req);
  if (!garde.ok) return garde.response;
  try {
    const comptes = await rechiffrerComptes(prisma);
    console.info(JSON.stringify({ tag: '[jetons][rechiffrement]', comptes }));
    return NextResponse.json({ comptes_rechiffres: comptes, etat: await etatJetons(prisma) });
  } catch (e) {
    const r = indisponible(e);
    if (r) return r;
    throw e;
  }
}
