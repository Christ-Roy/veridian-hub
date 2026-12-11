/**
 * Accès d'une personne (session Hub) au coffre d'UNE organisation (VER-284). Lecture : tout membre. Écriture (poser,
 * tourner, supprimer) : propriétaire ou administrateur seulement. Le tenant demandé doit exister et être vivant ;
 * `roleAuHub` renvoie null sinon, donc un tenant d'un autre ne se voit jamais.
 */
import { NextResponse } from 'next/server';

import { roleAuHub } from '@/lib/delegation/interrupteur';
import { CoffreIndisponible } from '@/lib/coffre/chiffre';
import { ErreurCoffre } from '@/lib/coffre/service';
import { contexteUtilisateur } from '@/lib/ia/contexte';
import { prisma } from '@/lib/prisma';

/** Réponse d'une erreur du coffre : jamais le message brut (il peut porter une valeur). */
export function erreurCoffre(err: unknown): NextResponse {
  if (err instanceof ErreurCoffre) return NextResponse.json({ error: err.raison }, { status: err.statut });
  if (err instanceof CoffreIndisponible) return NextResponse.json({ error: 'coffre_indisponible' }, { status: 503 });
  console.error('[coffre] échec', err instanceof Error ? err.name : 'erreur');
  return NextResponse.json({ error: 'erreur_interne' }, { status: 500 });
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Acces = { hubUserId: string; email: string; tenantId: string; role: 'owner' | 'admin' | 'member' };

export async function accesOrganisation(tenantId: unknown, ecrire: boolean): Promise<Acces | NextResponse> {
  if (typeof tenantId !== 'string' || !UUID.test(tenantId)) return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const role = await roleAuHub(prisma, tenantId, c.hubUserId);
  if (!role) return NextResponse.json({ error: 'espace_introuvable' }, { status: 404 });
  if (ecrire && role === 'member') return NextResponse.json({ error: 'role_insuffisant' }, { status: 403 });
  return { hubUserId: c.hubUserId, email: c.email, tenantId, role };
}
