/**
 * Coffre d'organisation (VER-284, docs/COFFRE.md). Seul module qui lit ou écrit la colonne `scelle`.
 *
 * Périmètre : un secret appartient à UN tenant. Une liste ne renvoie jamais de valeur. La valeur ne sort que par
 * `lireClair` (serveur seulement) ou `lireParApp` (appel signé d'une app, pour ses seuls secrets). Chaque lecture
 * écrit une ligne d'audit AVANT de rendre la valeur : si l'audit échoue, aucune valeur ne sort.
 */
import type { PrismaClient } from '@prisma/client';

import { contexteGenre, empreinte, estGenre, finDeCle, ouvrir, sceller, type Genre } from './chiffre';

export const VERSION = 'v2';
const NOM = /^[A-Za-zÀ-ÖØ-öø-ÿ0-9][A-Za-zÀ-ÖØ-öø-ÿ0-9 ._-]{1,79}$/;
const APP = /^[a-z][a-z0-9-]{1,29}$/;

export type Db = Pick<PrismaClient, 'coffreSecret' | 'auditLog' | 'tenant'>;

export class ErreurCoffre extends Error {
  constructor(
    public readonly raison: string,
    public readonly statut: number = 400,
  ) {
    super(raison);
  }
}

/** Ce qu'une liste peut montrer : jamais la valeur, ni son scellé, ni son empreinte. */
export type VueSecret = {
  id: string;
  nom: string;
  genre: Genre;
  app: string | null;
  fin: string;
  creeLe: string;
  tourneLe: string | null;
  dernierUsage: string | null;
  auteur: string;
};

type Ligne = {
  id: string;
  tenantId: string;
  nom: string;
  genre: string;
  app: string | null;
  scelle: string;
  empreinte: string;
  fin: string;
  creeLe: Date;
  tourneLe: Date | null;
  dernierUsage: Date | null;
  auteur: string;
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const vue = (l: Pick<Ligne, 'id' | 'nom' | 'genre' | 'app' | 'fin' | 'creeLe' | 'tourneLe' | 'dernierUsage' | 'auteur'>): VueSecret => ({
  id: l.id,
  nom: l.nom,
  genre: l.genre as Genre,
  app: l.app,
  fin: l.fin,
  creeLe: l.creeLe.toISOString(),
  tourneLe: iso(l.tourneLe),
  dernierUsage: iso(l.dernierUsage),
  auteur: l.auteur,
});

/** Colonnes d'une liste. Explicite : ajouter `scelle` ici briserait le contrat (__tests__/contrat/coffre-sans-valeur.test.ts). */
const COLONNES_LISTE = { id: true, nom: true, genre: true, app: true, fin: true, creeLe: true, tourneLe: true, dernierUsage: true, auteur: true } as const;

function valeurValide(v: string): string {
  const t = v.trim();
  if (t.length < 8 || t.length > 4096 || /\s/.test(t)) throw new ErreurCoffre('valeur_invalide');
  return t;
}

/** Journal d'audit sans valeur. Écrit directement (pas writeAuditLog, qui avale les erreurs) : une lecture sans audit ne rend rien. */
async function tracer(db: Db, action: string, actor: string, tenantId: string, payload: Record<string, string | null>): Promise<void> {
  await db.auditLog.create({ data: { action, actor, targetType: 'tenant', targetId: tenantId, payload } });
}

export async function poser(
  db: Db,
  e: { tenantId: string; nom: string; genre: unknown; app?: string | null; valeur: string; auteur: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<VueSecret> {
  const nom = e.nom.trim();
  if (!NOM.test(nom)) throw new ErreurCoffre('nom_invalide');
  if (!estGenre(e.genre)) throw new ErreurCoffre('genre_invalide');
  const app = e.app ? e.app : null;
  if (app !== null && !APP.test(app)) throw new ErreurCoffre('app_invalide');
  const valeur = valeurValide(e.valeur);
  const genre = e.genre;
  const donnees = {
    tenantId: e.tenantId,
    nom,
    genre,
    app,
    scelle: sceller(valeur, contexteGenre(genre), VERSION, env),
    empreinte: empreinte(valeur, contexteGenre(genre), env),
    fin: finDeCle(valeur),
    auteur: e.auteur,
  };
  let l: Ligne;
  try {
    l = (await db.coffreSecret.create({ data: donnees, select: COLONNES_LISTE })) as unknown as Ligne;
  } catch (err) {
    if ((err as { code?: string }).code === 'P2002') throw new ErreurCoffre('nom_pris', 409);
    throw err;
  }
  await tracer(db, 'coffre.pose', e.auteur, e.tenantId, { nom, genre, app, fin: donnees.fin });
  return vue(l);
}

/** Liste sans valeur : le seul chemin de lecture d'une liste. */
export async function lister(db: Db, tenantId: string): Promise<VueSecret[]> {
  const rows = await db.coffreSecret.findMany({ where: { tenantId }, orderBy: { nom: 'asc' }, select: COLONNES_LISTE });
  return rows.map((r) => vue(r as unknown as Ligne));
}

/** Rotation : une nouvelle valeur remplace l'ancienne. Une valeur identique est refusée (rien ne change). */
export async function tourner(db: Db, e: { tenantId: string; id: string; valeur: string; auteur: string }, env: NodeJS.ProcessEnv = process.env): Promise<VueSecret> {
  const l = await db.coffreSecret.findFirst({ where: { id: e.id, tenantId: e.tenantId } });
  if (!l) throw new ErreurCoffre('introuvable', 404);
  const valeur = valeurValide(e.valeur);
  const genre = estGenre(l.genre) ? l.genre : 'autre';
  const emp = empreinte(valeur, contexteGenre(genre), env);
  if (emp === l.empreinte) throw new ErreurCoffre('valeur_identique');
  const maj = await db.coffreSecret.update({
    where: { id: l.id },
    data: { scelle: sceller(valeur, contexteGenre(genre), VERSION, env), empreinte: emp, fin: finDeCle(valeur), tourneLe: new Date() },
    select: COLONNES_LISTE,
  });
  await tracer(db, 'coffre.rotation', e.auteur, e.tenantId, { nom: l.nom, genre });
  return vue(maj as unknown as Ligne);
}

export async function supprimer(db: Db, e: { tenantId: string; id: string; auteur: string }): Promise<boolean> {
  const l = await db.coffreSecret.findFirst({ where: { id: e.id, tenantId: e.tenantId }, select: { nom: true, genre: true } });
  if (!l) return false;
  const r = await db.coffreSecret.deleteMany({ where: { id: e.id, tenantId: e.tenantId } });
  if (r.count === 0) return false;
  await tracer(db, 'coffre.suppression', e.auteur, e.tenantId, { nom: l.nom, genre: l.genre });
  return true;
}

function ouvrirLigne(l: Ligne, env: NodeJS.ProcessEnv): string {
  return ouvrir(l.scelle, contexteGenre(l.genre as Genre), VERSION, env);
}

/** La valeur, pour le serveur qui la demande (une page, une route de son propre tenant). Audit d'abord. */
export async function lireClair(db: Db, e: { tenantId: string; id: string; auteur: string }, env: NodeJS.ProcessEnv = process.env): Promise<{ nom: string; genre: Genre; app: string | null; valeur: string } | null> {
  const l = (await db.coffreSecret.findFirst({ where: { id: e.id, tenantId: e.tenantId } })) as Ligne | null;
  if (!l) return null;
  await tracer(db, 'coffre.lecture', e.auteur, e.tenantId, { nom: l.nom, genre: l.genre });
  await db.coffreSecret.update({ where: { id: l.id }, data: { dernierUsage: new Date() } });
  return { nom: l.nom, genre: l.genre as Genre, app: l.app, valeur: ouvrirLigne(l, env) };
}

/**
 * La valeur d'UN secret d'une app, pour l'appel signé de cette app (identité vérifiée en amont). Une app ne lit jamais
 * un secret d'une autre, ni un secret sans app. Espace suspendu ou supprimé : rien.
 */
export async function lireParApp(db: Db, e: { tenantId: string; app: string; nom: string }, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const t = await db.tenant.findFirst({ where: { id: e.tenantId, deletedAt: null, status: { notIn: ['suspended', 'deleted'] } }, select: { id: true } });
  if (!t) return null;
  const l = (await db.coffreSecret.findFirst({ where: { tenantId: e.tenantId, app: e.app, nom: e.nom } })) as Ligne | null;
  if (!l) return null;
  await tracer(db, 'coffre.lecture_app', `app:${e.app}`, e.tenantId, { nom: l.nom, genre: l.genre });
  await db.coffreSecret.update({ where: { id: l.id }, data: { dernierUsage: new Date() } });
  return ouvrirLigne(l, env);
}
