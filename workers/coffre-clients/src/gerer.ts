/**
 * Routes du Worker coffre-clients (VER-284). Ordre de chaque requête : jeton (signature, émetteur, audience, délai),
 * portée, périmètre (l'organisation vient du JETON, jamais de la requête), puis audit ÉCRIT avant toute valeur rendue.
 *
 *   GET    /secrets               coffre:lecture   liste sans valeur (une app ne voit que les siens)
 *   GET    /secrets/valeur?nom=   coffre:lecture   la valeur (personne : refusé ; app : ses secrets seulement)
 *   POST   /secrets               coffre:ecriture  poser
 *   PUT    /secrets/:id           coffre:ecriture  faire tourner
 *   DELETE /secrets/:id           coffre:ecriture  supprimer
 *   GET    /audit?limite=         coffre:gestion   journal (jamais de valeur)
 */
import { compterEtAlerter } from './alerte';
import { empreinte, finDeValeur, ouvrirScelle, sceller } from './chiffre';
import { auditer, auditLister, inserer, listerMeta, marquerUsage, mettreAJourValeur, supprimer, trouverParId, trouverParNom } from './donnees';
import { JetonRefuse, verifierJeton } from './jeton';
import type { Deps, Env, Jwks, LigneSecret, MetaSecret, Revendications, Scope } from './types';

const NOM = /^[A-Za-zÀ-ÖØ-öø-ÿ0-9][A-Za-zÀ-ÖØ-öø-ÿ0-9 ._-]{1,79}$/;
const APP = /^[a-z][a-z0-9-]{1,29}$/;
/** Genres ouverts : une forme validée par expression (minuscules, chiffres, tirets), pas une liste figée. */
const GENRE = /^[a-z][a-z0-9-]{1,39}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JWKS_DUREE_MS = 300_000;
const JWKS_RELECTURE_MIN_MS = 30_000;

let cacheJwks: { lu: number; jwks: Jwks } | null = null;

/** Pour les tests : oublie le JWKS mémorisé. */
export function reinitialiserCacheJwks(): void {
  cacheJwks = null;
}

async function obtenirJwks(env: Env, deps: Deps, forcer: boolean): Promise<Jwks> {
  const t = deps.maintenant();
  if (cacheJwks && !forcer && t - cacheJwks.lu < JWKS_DUREE_MS) return cacheJwks.jwks;
  // Une clé inconnue ne relit le point que si la mémoire a plus de 30 s : pas de rafale de requêtes vers le Hub.
  if (cacheJwks && forcer && t - cacheJwks.lu < JWKS_RELECTURE_MIN_MS) return cacheJwks.jwks;
  const r = await deps.fetch(env.JWKS_URL);
  if (!r.ok) throw new JetonRefuse('jwks_indisponible');
  const jwks = (await r.json()) as Jwks;
  cacheJwks = { lu: t, jwks };
  return jwks;
}

const json = (corps: unknown, statut = 200): Response =>
  new Response(JSON.stringify(corps), { status: statut, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const refus = (erreur: string, statut: number): Response => json({ erreur }, statut);
const qui = (c: Revendications): string => `${c.veridian_sujet}:${c.sub}`;
const quand = (deps: Deps): string => new Date(deps.maintenant()).toISOString();

async function authentifier(req: Request, env: Env, deps: Deps, portee: Scope): Promise<Revendications | Response> {
  const entete = req.headers.get('authorization') ?? '';
  if (!entete.startsWith('Bearer ')) return refus('jeton_absent', 401);
  let c: Revendications;
  try {
    c = await verifierJeton(entete.slice(7).trim(), { issuer: env.ISSUER, maintenant: Math.floor(deps.maintenant() / 1000), obtenirJwks: (f) => obtenirJwks(env, deps, f) });
  } catch (e) {
    return refus(e instanceof JetonRefuse ? e.raison : 'jeton_invalide', 401);
  }
  if (c.scope.indexOf(portee) < 0) return refus('portee_absente', 403);
  return c;
}

function valeurValide(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length >= 8 && t.length <= 4096 && !/\s/.test(t) ? t : null;
}

async function corpsJson(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const x = await req.json();
    return x && typeof x === 'object' ? (x as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function lister(req: Request, env: Env, deps: Deps): Promise<Response> {
  const c = await authentifier(req, env, deps, 'coffre:lecture');
  if (c instanceof Response) return c;
  let meta: MetaSecret[] = await listerMeta(env.DB, c.veridian_org);
  if (c.app !== undefined) meta = meta.filter((m) => m.app === c.app);
  await auditer(env.DB, { quand: quand(deps), qui: qui(c), org: c.veridian_org, nom: null, app: c.app ?? null, action: 'coffre.liste' });
  return json({ secrets: meta });
}

async function lireValeur(req: Request, env: Env, deps: Deps): Promise<Response> {
  const c = await authentifier(req, env, deps, 'coffre:lecture');
  if (c instanceof Response) return c;
  // Une personne ne lit pas de valeur : l'écran n'en a pas besoin. Seul un jeton d'app ou de compte de service en lit.
  if (c.veridian_sujet === 'personne') return refus('sujet_refuse', 403);
  const nom = new URL(req.url).searchParams.get('nom') ?? '';
  if (!NOM.test(nom)) return refus('nom_invalide', 400);
  const l: LigneSecret | null = await trouverParNom(env.DB, c.veridian_org, nom);
  if (!l) return refus('introuvable', 404);
  if (c.app !== undefined && l.app !== c.app) return refus('app_refusee', 403);
  let valeur: string;
  try {
    valeur = await ouvrirScelle(l.scelle, c.veridian_org, nom, env.COFFRE_MAITRE);
  } catch {
    // Pas de journal de la valeur, ni de l'erreur brute : seulement le fait.
    console.error(JSON.stringify({ tag: '[coffre-clients]', msg: 'scelle illisible', org: c.veridian_org }));
    return refus('scelle_illisible', 500);
  }
  await auditer(env.DB, { quand: quand(deps), qui: qui(c), org: c.veridian_org, nom, app: l.app, action: 'coffre.lecture' });
  await marquerUsage(env.DB, c.veridian_org, l.id, quand(deps));
  await compterEtAlerter(env.DB, env, c.veridian_org, deps.maintenant(), deps.fetch);
  return json({ nom, genre: l.genre, app: l.app, valeur });
}

async function poser(req: Request, env: Env, deps: Deps): Promise<Response> {
  const c = await authentifier(req, env, deps, 'coffre:ecriture');
  if (c instanceof Response) return c;
  const b = await corpsJson(req);
  if (!b || typeof b.nom !== 'string' || !NOM.test(b.nom)) return refus('nom_invalide', 400);
  if (typeof b.genre !== 'string' || !GENRE.test(b.genre)) return refus('genre_invalide', 400);
  let app: string | null = null;
  if (b.app !== undefined && b.app !== null && b.app !== '') {
    if (typeof b.app !== 'string' || !APP.test(b.app)) return refus('app_invalide', 400);
    app = b.app;
  }
  const valeur = valeurValide(b.valeur);
  if (valeur === null) return refus('valeur_invalide', 400);
  const nom = b.nom;
  if (await trouverParNom(env.DB, c.veridian_org, nom)) return refus('nom_pris', 409);
  const id = crypto.randomUUID();
  const ligne = {
    id,
    org: c.veridian_org,
    nom,
    genre: b.genre,
    app,
    scelle: await sceller(valeur, c.veridian_org, nom, env.COFFRE_MAITRE),
    empreinte: await empreinte(valeur, env.COFFRE_MAITRE),
    fin: finDeValeur(valeur),
    cree_le: quand(deps),
    auteur: qui(c),
  };
  await inserer(env.DB, ligne);
  await auditer(env.DB, { quand: quand(deps), qui: qui(c), org: c.veridian_org, nom, app, action: 'coffre.pose' });
  return json({ id, nom, genre: b.genre, app, fin: ligne.fin }, 201);
}

async function tourner(req: Request, env: Env, deps: Deps, id: string): Promise<Response> {
  const c = await authentifier(req, env, deps, 'coffre:ecriture');
  if (c instanceof Response) return c;
  const l = await trouverParId(env.DB, c.veridian_org, id);
  if (!l) return refus('introuvable', 404);
  const b = await corpsJson(req);
  const valeur = valeurValide(b?.valeur);
  if (valeur === null) return refus('valeur_invalide', 400);
  const emp = await empreinte(valeur, env.COFFRE_MAITRE);
  if (emp === l.empreinte) return refus('valeur_identique', 409);
  await mettreAJourValeur(env.DB, c.veridian_org, id, await sceller(valeur, c.veridian_org, l.nom, env.COFFRE_MAITRE), emp, finDeValeur(valeur), quand(deps));
  await auditer(env.DB, { quand: quand(deps), qui: qui(c), org: c.veridian_org, nom: l.nom, app: l.app, action: 'coffre.rotation' });
  return json({ id, fin: finDeValeur(valeur) });
}

async function supprimerSecret(req: Request, env: Env, deps: Deps, id: string): Promise<Response> {
  const c = await authentifier(req, env, deps, 'coffre:ecriture');
  if (c instanceof Response) return c;
  const l = await trouverParId(env.DB, c.veridian_org, id);
  if (!l) return refus('introuvable', 404);
  await supprimer(env.DB, c.veridian_org, id);
  await auditer(env.DB, { quand: quand(deps), qui: qui(c), org: c.veridian_org, nom: l.nom, app: l.app, action: 'coffre.suppression' });
  return json({ supprime: true });
}

async function auditerLecture(req: Request, env: Env, deps: Deps): Promise<Response> {
  const c = await authentifier(req, env, deps, 'coffre:gestion');
  if (c instanceof Response) return c;
  const brut = Number(new URL(req.url).searchParams.get('limite') ?? '100');
  const limite = Number.isFinite(brut) ? Math.min(Math.max(Math.floor(brut), 1), 500) : 100;
  await auditer(env.DB, { quand: quand(deps), qui: qui(c), org: c.veridian_org, nom: null, app: null, action: 'coffre.consultation_audit' });
  return json({ audit: await auditLister(env.DB, c.veridian_org, limite) });
}

export async function gerer(req: Request, env: Env, deps: Deps): Promise<Response> {
  const chemin = new URL(req.url).pathname;
  try {
    if (req.method === 'GET' && chemin === '/secrets') return await lister(req, env, deps);
    if (req.method === 'GET' && chemin === '/secrets/valeur') return await lireValeur(req, env, deps);
    if (req.method === 'POST' && chemin === '/secrets') return await poser(req, env, deps);
    if (req.method === 'GET' && chemin === '/audit') return await auditerLecture(req, env, deps);
    const m = /^\/secrets\/([^/]+)$/.exec(chemin);
    if (m && UUID.test(m[1]) && req.method === 'PUT') return await tourner(req, env, deps, m[1]);
    if (m && UUID.test(m[1]) && req.method === 'DELETE') return await supprimerSecret(req, env, deps, m[1]);
    return refus('introuvable', 404);
  } catch (e) {
    console.error(JSON.stringify({ tag: '[coffre-clients]', msg: 'erreur', nom: e instanceof Error ? e.name : 'erreur' }));
    return refus('erreur_interne', 500);
  }
}
