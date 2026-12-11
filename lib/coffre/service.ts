/**
 * Coffre d'organisation (VER-284, docs/COFFRE.md). Logique : chiffrement, validation, audit, gardes. Le stockage passe
 * par des ports (`magasin.ts`) : le service ne voit jamais Prisma, et un magasin ne voit jamais une valeur en clair.
 *
 * Périmètre : un secret appartient à UN tenant. Une liste ne renvoie jamais de valeur. La valeur ne sort que par
 * `lireClair` (serveur seulement) ou `lireParApp` (appel signé d'une app, pour ses seuls secrets). Chaque lecture
 * écrit une ligne d'audit AVANT de rendre la valeur : si l'audit échoue, aucune valeur ne sort.
 */
import { contexteGenre, empreinte, estGenre, finDeCle, ouvrir, sceller, type Genre } from './chiffre';
import { DoublonNom, type Meta, type PortsCoffre, type Scelle } from './magasin';

export const VERSION = 'v2';
const NOM = /^[A-Za-zÀ-ÖØ-öø-ÿ0-9][A-Za-zÀ-ÖØ-öø-ÿ0-9 ._-]{1,79}$/;
const APP = /^[a-z][a-z0-9-]{1,29}$/;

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

const iso = (d: Date | null) => (d ? d.toISOString() : null);
const vue = (l: Meta): VueSecret => ({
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

function valeurValide(v: string): string {
  const t = v.trim();
  if (t.length < 8 || t.length > 4096 || /\s/.test(t)) throw new ErreurCoffre('valeur_invalide');
  return t;
}

export async function poser(
  p: PortsCoffre,
  e: { tenantId: string; nom: string; genre: unknown; app?: string | null; valeur: string; auteur: string },
  env: NodeJS.ProcessEnv = process.env,
): Promise<VueSecret> {
  const nom = e.nom.trim();
  if (!NOM.test(nom)) throw new ErreurCoffre('nom_invalide');
  if (!estGenre(e.genre)) throw new ErreurCoffre('genre_invalide');
  const genre = e.genre;
  const app = e.app ? e.app : null;
  if (app !== null && !APP.test(app)) throw new ErreurCoffre('app_invalide');
  const valeur = valeurValide(e.valeur);
  let l: Meta;
  try {
    l = await p.magasin.inserer({
      tenantId: e.tenantId,
      nom,
      genre,
      app,
      scelle: sceller(valeur, contexteGenre(genre), VERSION, env),
      empreinte: empreinte(valeur, contexteGenre(genre), env),
      fin: finDeCle(valeur),
      auteur: e.auteur,
    });
  } catch (err) {
    if (err instanceof DoublonNom) throw new ErreurCoffre('nom_pris', 409);
    throw err;
  }
  await p.journal.ecrire({ action: 'coffre.pose', actor: e.auteur, tenantId: e.tenantId, payload: { nom, genre, app, fin: l.fin } });
  return vue(l);
}

/** Liste sans valeur : le seul chemin de lecture d'une liste. */
export async function lister(p: PortsCoffre, tenantId: string): Promise<VueSecret[]> {
  return (await p.magasin.lister(tenantId)).map(vue);
}

/** Rotation : une nouvelle valeur remplace l'ancienne. Une valeur identique est refusée (rien ne change). */
export async function tourner(p: PortsCoffre, e: { tenantId: string; id: string; valeur: string; auteur: string }, env: NodeJS.ProcessEnv = process.env): Promise<VueSecret> {
  const l = await p.magasin.trouver({ id: e.id, tenantId: e.tenantId });
  if (!l) throw new ErreurCoffre('introuvable', 404);
  const valeur = valeurValide(e.valeur);
  const genre = estGenre(l.genre) ? l.genre : 'autre';
  const emp = empreinte(valeur, contexteGenre(genre), env);
  if (emp === l.empreinte) throw new ErreurCoffre('valeur_identique');
  const maj = await p.magasin.mettreAJour(e.id, e.tenantId, { scelle: sceller(valeur, contexteGenre(genre), VERSION, env), empreinte: emp, fin: finDeCle(valeur), tourneLe: new Date() });
  await p.journal.ecrire({ action: 'coffre.rotation', actor: e.auteur, tenantId: e.tenantId, payload: { nom: l.nom, genre } });
  return vue(maj);
}

export async function supprimer(p: PortsCoffre, e: { tenantId: string; id: string; auteur: string }): Promise<boolean> {
  const l = await p.magasin.trouver({ id: e.id, tenantId: e.tenantId });
  if (!l) return false;
  if (!(await p.magasin.supprimer(e.id, e.tenantId))) return false;
  await p.journal.ecrire({ action: 'coffre.suppression', actor: e.auteur, tenantId: e.tenantId, payload: { nom: l.nom, genre: l.genre } });
  return true;
}

function ouvrirLigne(l: Scelle, env: NodeJS.ProcessEnv): string {
  return ouvrir(l.scelle, contexteGenre(l.genre as Genre), VERSION, env);
}

/** La valeur, pour le serveur qui la demande (une page, une route de son propre tenant). Audit d'abord. */
export async function lireClair(p: PortsCoffre, e: { tenantId: string; id: string; auteur: string }, env: NodeJS.ProcessEnv = process.env): Promise<{ nom: string; genre: Genre; app: string | null; valeur: string } | null> {
  const l = await p.magasin.trouver({ id: e.id, tenantId: e.tenantId });
  if (!l) return null;
  await p.journal.ecrire({ action: 'coffre.lecture', actor: e.auteur, tenantId: e.tenantId, payload: { nom: l.nom, genre: l.genre } });
  await p.magasin.marquerUsage(l.id, e.tenantId, new Date());
  return { nom: l.nom, genre: l.genre as Genre, app: l.app, valeur: ouvrirLigne(l, env) };
}

/**
 * La valeur d'UN secret d'une app, pour l'appel signé de cette app (identité vérifiée en amont). Une app ne lit jamais
 * un secret d'une autre, ni un secret sans app. Espace suspendu ou supprimé : rien.
 */
export async function lireParApp(p: PortsCoffre, e: { tenantId: string; app: string; nom: string }, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  if (!(await p.espaces.tenantVivant(e.tenantId))) return null;
  const l = await p.magasin.trouver({ tenantId: e.tenantId, app: e.app, nom: e.nom });
  if (!l) return null;
  await p.journal.ecrire({ action: 'coffre.lecture_app', actor: `app:${e.app}`, tenantId: e.tenantId, payload: { nom: l.nom, genre: l.genre } });
  await p.magasin.marquerUsage(l.id, e.tenantId, new Date());
  return ouvrirLigne(l, env);
}
