/**
 * POST /api/fournisseurs/[fournisseur]/jeton : une app (signée, serveur à serveur) demande un jeton d'accès frais pour UN espace.
 * Réponse : `{ access_token, expire_le, compte, scopes }`. Jamais le refresh token. L'app doit être activée pour cet espace.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

import { verifierAppelSigne } from '@/lib/fournisseurs/appel-signe';
import { appAutorisee, jetonPour } from '@/lib/fournisseurs/connexion';
import { fournisseur, usagesPermis } from '@/lib/fournisseurs/registre';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({ tenantId: z.string().uuid(), usage: z.string().max(40) });
const sans = { 'cache-control': 'no-store' };

export async function POST(request: NextRequest, { params }: { params: Promise<{ fournisseur: string }> }) {
  const { fournisseur: cle } = await params;
  const f = fournisseur(cle);
  if (!f) return NextResponse.json({ error: 'fournisseur_inconnu' }, { status: 404, headers: sans });

  const corps = await request.text();
  const appel = verifierAppelSigne(request.headers, corps);
  if (!appel.ok) return NextResponse.json({ error: appel.raison }, { status: appel.statut, headers: sans });

  let brut: unknown = null;
  try {
    brut = JSON.parse(corps);
  } catch {
    brut = null;
  }
  const p = Corps.safeParse(brut);
  if (!p.success) return NextResponse.json({ error: 'corps_invalide' }, { status: 400, headers: sans });
  if (!usagesPermis(appel.app, [p.data.usage])) return NextResponse.json({ error: 'usage_non_permis' }, { status: 403, headers: sans });
  if (!(await appAutorisee(prisma, p.data.tenantId, appel.appKey))) return NextResponse.json({ error: 'app_non_autorisee' }, { status: 403, headers: sans });

  const r = await jetonPour({ f, tenantId: p.data.tenantId, usage: p.data.usage, db: prisma });
  switch (r.statut) {
    case 'ok':
      return NextResponse.json({ access_token: r.access_token, expire_le: r.expire_le.toISOString(), compte: r.compte, scopes: r.scopes }, { headers: sans });
    case 'absent':
      return NextResponse.json({ error: 'non_connecte' }, { status: 404, headers: sans });
    case 'usage_non_accorde':
      return NextResponse.json({ error: 'usage_non_accorde' }, { status: 409, headers: sans });
    case 'a_rebrancher':
      return NextResponse.json({ error: 'a_rebrancher' }, { status: 409, headers: sans });
    default:
      return NextResponse.json({ error: 'fournisseur_indisponible' }, { status: 503, headers: sans });
  }
}
