/** Accès D1 du Worker. Toutes les requêtes portent l'organisation : aucune lecture hors de son périmètre. */
import type { D1Like, LigneAudit, LigneSecret, MetaSecret } from './types';

const META = 'id, nom, genre, app, fin, cree_le, tourne_le, dernier_usage, auteur';

export async function trouverParNom(db: D1Like, org: string, nom: string): Promise<LigneSecret | null> {
  return db.prepare('SELECT * FROM secrets WHERE org = ? AND nom = ?').bind(org, nom).first<LigneSecret>();
}

export async function trouverParId(db: D1Like, org: string, id: string): Promise<LigneSecret | null> {
  return db.prepare('SELECT * FROM secrets WHERE org = ? AND id = ?').bind(org, id).first<LigneSecret>();
}

/** Liste sans scellé ni empreinte : la requête ne les sélectionne même pas. */
export async function listerMeta(db: D1Like, org: string): Promise<MetaSecret[]> {
  const r = await db.prepare(`SELECT ${META} FROM secrets WHERE org = ? ORDER BY nom`).bind(org).all<MetaSecret>();
  return r.results;
}

export async function inserer(db: D1Like, l: Omit<LigneSecret, 'tourne_le' | 'dernier_usage'>): Promise<void> {
  await db
    .prepare('INSERT INTO secrets (id, org, nom, genre, app, scelle, empreinte, fin, cree_le, auteur) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(l.id, l.org, l.nom, l.genre, l.app, l.scelle, l.empreinte, l.fin, l.cree_le, l.auteur)
    .run();
}

export async function mettreAJourValeur(db: D1Like, org: string, id: string, scelle: string, empreinte: string, fin: string, tourneLe: string): Promise<void> {
  await db.prepare('UPDATE secrets SET scelle = ?, empreinte = ?, fin = ?, tourne_le = ? WHERE org = ? AND id = ?').bind(scelle, empreinte, fin, tourneLe, org, id).run();
}

export async function supprimer(db: D1Like, org: string, id: string): Promise<boolean> {
  const r = await db.prepare('DELETE FROM secrets WHERE org = ? AND id = ?').bind(org, id).run();
  return (r.meta?.changes ?? 0) > 0;
}

export async function marquerUsage(db: D1Like, org: string, id: string, quand: string): Promise<void> {
  await db.prepare('UPDATE secrets SET dernier_usage = ? WHERE org = ? AND id = ?').bind(quand, org, id).run();
}

export async function auditer(db: D1Like, e: { quand: string; qui: string; org: string; nom: string | null; app: string | null; action: string }): Promise<void> {
  await db.prepare('INSERT INTO audit (quand, qui, org, nom, app, action) VALUES (?, ?, ?, ?, ?, ?)').bind(e.quand, e.qui, e.org, e.nom, e.app, e.action).run();
}

/** Lignes d'audit d'une organisation, les plus récentes d'abord. La valeur n'y figure jamais. */
export async function auditLister(db: D1Like, org: string, limite: number): Promise<LigneAudit[]> {
  const r = await db.prepare('SELECT id, quand, qui, org, nom, app, action FROM audit WHERE org = ? ORDER BY id DESC LIMIT ?').bind(org, limite).all<LigneAudit>();
  return r.results;
}

/** Compte une lecture de valeur pour (org, heure) et renvoie le total de l'heure. */
export async function compterLecture(db: D1Like, org: string, heure: string): Promise<number> {
  await db
    .prepare('INSERT INTO compteurs_lecture (org, heure, lectures) VALUES (?, ?, 1) ON CONFLICT (org, heure) DO UPDATE SET lectures = lectures + 1')
    .bind(org, heure)
    .run();
  const l = await db.prepare('SELECT lectures FROM compteurs_lecture WHERE org = ? AND heure = ?').bind(org, heure).first<{ lectures: number }>();
  return l ? Number(l.lectures) : 0;
}

/** Prend le droit d'alerter pour (org, heure) : vrai une seule fois, même si plusieurs lectures franchissent le seuil. */
export async function prendreAlerte(db: D1Like, org: string, heure: string, quand: string): Promise<boolean> {
  const r = await db.prepare('UPDATE compteurs_lecture SET alerte_le = ? WHERE org = ? AND heure = ? AND alerte_le IS NULL').bind(quand, org, heure).run();
  return (r.meta?.changes ?? 0) > 0;
}
