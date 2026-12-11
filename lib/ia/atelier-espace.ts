/**
 * L'espace où vit l'atelier d'un utilisateur (VER-278) : un espace dont il est propriétaire ou membre (espacesDe, la règle
 * de la porte MCP), jamais un tenant choisi par le navigateur sans cette vérification. Sans espace demandé : le premier dont
 * l'atelier est ouvert, sinon le premier (les siens d'abord).
 */
import { NextResponse } from 'next/server';

import { fermeeIci, reponseFermee } from '@/lib/federation/session';
import { espacesDe } from '@/lib/mcp/catalogue';
import { prisma } from '@/lib/prisma';

import { premierEspaceOuvert } from './atelier';
import type { ContexteIa } from './contexte';

export async function espaceAtelier(c: ContexteIa, demande: unknown): Promise<{ tenantId: string } | NextResponse> {
  const ids = (await espacesDe(prisma, c.hubUserId, c.qui.preuve)).map((e) => e.id);
  if (!ids.length) return NextResponse.json({ error: 'sans_espace' }, { status: 403 });
  let tenantId: string;
  if (demande !== undefined && demande !== null && demande !== '') {
    if (typeof demande !== 'string' || !ids.includes(demande)) return NextResponse.json({ error: 'non_membre' }, { status: 403 });
    tenantId = demande;
  } else {
    tenantId = (await premierEspaceOuvert(prisma as never, ids)) ?? ids[0];
  }
  if (await fermeeIci(c.hubUserId, tenantId)) return reponseFermee();
  return { tenantId };
}
