/**
 * Coffre clients, côté Hub (VER-284, docs/COFFRE.md). Le Hub valide, décide des droits (jeton-coffre.ts) et appelle le
 * Worker `coffre-clients`, qui seul chiffre et audite. Le Hub ne tient ni la clé ni le chiffré.
 */
import { ErreurJeton, emettreJetonCoffre, type PortsJeton, type Portee } from './jeton-coffre';
import type { CoffreClients, LigneAudit, Meta } from './magasin';

export class ErreurCoffre extends Error {
  constructor(
    public readonly raison: string,
    public readonly statut: number = 400,
  ) {
    super(raison);
  }
}

export type Ports = { clients: CoffreClients; jetons: PortsJeton };
export type VueSecret = Meta;

const NOM = /^[A-Za-zÀ-ÖØ-öø-ÿ0-9][A-Za-zÀ-ÖØ-öø-ÿ0-9 ._-]{1,79}$/;
const APP = /^[a-z][a-z0-9-]{1,29}$/;
/** Genres ouverts (décision C, VER-284) : une forme validée par expression, comme au Worker. */
export const GENRE_SECRET = /^[a-z][a-z0-9-]{1,39}$/;

function valeurValide(v: string): string {
  const t = v.trim();
  if (t.length < 8 || t.length > 4096 || /\s/.test(t)) throw new ErreurCoffre('valeur_invalide');
  return t;
}

/** Le jeton d'un appelant, ou la raison du refus traduite en erreur du coffre. */
async function jetonDe(p: Ports, d: Parameters<typeof emettreJetonCoffre>[1], portees: Portee[]): Promise<string> {
  try {
    return (await emettreJetonCoffre(p.jetons, d, portees)).jeton;
  } catch (e) {
    if (e instanceof ErreurJeton) throw new ErreurCoffre(e.raison, e.statut);
    throw e;
  }
}

const ecran = (tenantId: string, hubUserId: string) => ({ kind: 'ecran' as const, tenantId, hubUserId });

export async function lister(p: Ports, tenantId: string, hubUserId: string): Promise<VueSecret[]> {
  return p.clients.lister(await jetonDe(p, ecran(tenantId, hubUserId), ['coffre:lecture']));
}

export async function poser(
  p: Ports,
  e: { tenantId: string; hubUserId: string; nom: string; genre: unknown; app?: string | null; valeur: string },
): Promise<{ id: string; fin: string }> {
  const nom = e.nom.trim();
  if (!NOM.test(nom)) throw new ErreurCoffre('nom_invalide');
  if (typeof e.genre !== 'string' || !GENRE_SECRET.test(e.genre)) throw new ErreurCoffre('genre_invalide');
  const app = e.app ? e.app : null;
  if (app !== null && !APP.test(app)) throw new ErreurCoffre('app_invalide');
  const valeur = valeurValide(e.valeur);
  return p.clients.poser(await jetonDe(p, ecran(e.tenantId, e.hubUserId), ['coffre:ecriture']), { nom, genre: e.genre, app, valeur });
}

export async function tourner(p: Ports, e: { tenantId: string; hubUserId: string; id: string; valeur: string }): Promise<{ id: string; fin: string }> {
  const valeur = valeurValide(e.valeur);
  return p.clients.tourner(await jetonDe(p, ecran(e.tenantId, e.hubUserId), ['coffre:ecriture']), e.id, valeur);
}

export async function supprimer(p: Ports, e: { tenantId: string; hubUserId: string; id: string }): Promise<boolean> {
  return p.clients.supprimer(await jetonDe(p, ecran(e.tenantId, e.hubUserId), ['coffre:ecriture']), e.id);
}

/** Journal d'audit de l'organisation : propriétaire ou admin seulement (le rôle est vérifié à l'émission du jeton). */
export async function auditer(p: Ports, e: { tenantId: string; hubUserId: string; limite: number }): Promise<LigneAudit[]> {
  return p.clients.audit(await jetonDe(p, ecran(e.tenantId, e.hubUserId), ['coffre:gestion']), e.limite);
}

/**
 * Jeton de lecture pour une app signée (§6.1) : l'app l'emporte et lit DIRECTEMENT au Worker, ses seuls secrets.
 * La valeur ne transite plus par le Hub.
 */
export async function jetonPourApp(p: Ports, e: { tenantId: string; app: string }): Promise<{ jeton: string; expireLe: string }> {
  try {
    const r = await emettreJetonCoffre(p.jetons, { kind: 'app', app: e.app, tenantId: e.tenantId }, ['coffre:lecture']);
    return { jeton: r.jeton, expireLe: r.expireLe };
  } catch (err) {
    if (err instanceof ErreurJeton) throw new ErreurCoffre(err.raison, err.statut);
    throw err;
  }
}
