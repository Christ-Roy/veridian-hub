/**
 * Accès d'une personne (session Hub) au coffre d'UNE organisation (VER-284). Lecture : tout membre. Écriture (poser,
 * tourner, supprimer) : propriétaire ou administrateur seulement. Le tenant doit exister et être vivant ; sinon, ou si
 * la personne n'y est pas, il n'existe pas pour elle (404). Le rôle vient du port `espaces`, jamais de Prisma ici.
 */
import { NextResponse } from 'next/server';

import { CoffreIndisponible } from '@/lib/coffre/chiffre';

import type { EspacesCoffre, RoleCoffre } from './magasin';
import { ErreurCoffre } from './service';

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Réponse d'une erreur du coffre : jamais le message brut (il peut porter une valeur). */
export function erreurCoffre(err: unknown): NextResponse {
  if (err instanceof ErreurCoffre) return NextResponse.json({ error: err.raison }, { status: err.statut });
  if (err instanceof CoffreIndisponible) return NextResponse.json({ error: 'coffre_indisponible' }, { status: 503 });
  console.error('[coffre] échec', err instanceof Error ? err.name : 'erreur');
  return NextResponse.json({ error: 'erreur_interne' }, { status: 500 });
}

export type Acces = { hubUserId: string; email: string; tenantId: string; role: RoleCoffre };

export async function accesOrganisation(espaces: EspacesCoffre, hubUserId: string, email: string, tenantId: unknown, ecrire: boolean): Promise<Acces | NextResponse> {
  if (typeof tenantId !== 'string' || !UUID.test(tenantId)) return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  const role = (await espaces.tenantVivant(tenantId)) ? await espaces.role(tenantId, hubUserId) : null;
  if (!role) return NextResponse.json({ error: 'espace_introuvable' }, { status: 404 });
  if (ecrire && role === 'member') return NextResponse.json({ error: 'role_insuffisant' }, { status: 403 });
  return { hubUserId, email, tenantId, role };
}
