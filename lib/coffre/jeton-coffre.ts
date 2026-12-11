/**
 * Émission des jetons du coffre clients (VER-284, coordination Hub). Le Hub garde les DROITS : c'est ici, et nulle part
 * ailleurs, qu'on décide qui peut obtenir quelle portée sur quelle organisation. Le Worker `coffre-clients` ne croit que
 * ces jetons : ES256 signés par la clé du Hub (MCP_SIGNING_JWK), `aud` = `coffre`, 5 minutes au plus.
 *
 * Trois appelants :
 * - `ecran` : une personne connectée au Hub, avec son rôle vérifié à l'instant (lecture ; écriture et audit pour
 *   propriétaire ou admin) ;
 * - `app` : une app signée §6.1, pour la lecture de ses seuls secrets ;
 * - `service` : un compte de service (VER-283). Ses portées viennent du port `comptes` ; l'échange RFC 8693 est derrière
 *   `echangeurRfc8693` (lib/mcp/echange.ts, autre branche : à raccorder à la fusion).
 *
 * Révocation : une organisation suspendue ou supprimée, une personne retirée, un compte retiré ne reçoivent plus de jeton.
 * Un jeton déjà émis dure au plus 5 minutes ; la clé du Hub, tournée, coupe tout au plus tard à l'expiration du JWKS mémorisé.
 */
import { APPS_FOURNISSEURS } from '@/lib/fournisseurs/registre';
import { cleSignature, signerJetonCoffre } from '@/lib/mcp/identite';

import type { EspacesCoffre, RoleCoffre } from './magasin';

export const AUDIENCE_COFFRE = 'coffre';
export const DUREE_JETON_S = 300;
export type Portee = 'coffre:lecture' | 'coffre:ecriture' | 'coffre:gestion';
export const PORTEES: readonly Portee[] = ['coffre:lecture', 'coffre:ecriture', 'coffre:gestion'];

export class ErreurJeton extends Error {
  constructor(
    public readonly raison: string,
    public readonly statut: number = 403,
  ) {
    super(raison);
  }
}

export type Demandeur =
  | { kind: 'ecran'; hubUserId: string; tenantId: string }
  | { kind: 'app'; app: string; tenantId: string }
  | { kind: 'service'; compte: string; tenantId: string };

/** Les portées qu'un compte de service a reçues de Veridian (VER-283). `null` : compte absent, retiré ou suspendu. */
export interface ComptesService {
  portees(tenantId: string, compte: string): Promise<Portee[] | null>;
}

export interface PortsJeton {
  espaces: EspacesCoffre;
  comptes: ComptesService;
}

/** Échange RFC 8693 d'un jeton de sujet contre un jeton d'audience `coffre` (VER-283). Branché à la fusion. */
export interface EchangeurRfc8693 {
  echanger(a: { jetonSujet: string; audience: typeof AUDIENCE_COFFRE; portees: Portee[]; tenantId: string }): Promise<string>;
}

export class EchangeNonRaccordee extends Error {
  constructor() {
    super('echange_non_raccorde');
    this.name = 'EchangeNonRaccordee';
  }
}

/** Par défaut : pas encore raccordé. Refuser est le seul comportement sûr tant que l'échange n'existe pas. */
export const echangeurRfc8693: EchangeurRfc8693 = {
  async echanger() {
    throw new EchangeNonRaccordee();
  },
};

export type JetonEmis = { jeton: string; expireLe: string; portees: Portee[] };

function verifierPortees(demandes: readonly Portee[]): void {
  if (demandes.length === 0) throw new ErreurJeton('portee_vide', 400);
  if (demandes.some((p) => PORTEES.indexOf(p) < 0)) throw new ErreurJeton('portee_inconnue', 400);
}

/** Droits d'une personne : lecture pour tout membre ; écriture et audit pour propriétaire ou admin. */
export function porteesEcran(role: RoleCoffre | null, demandes: readonly Portee[]): Portee[] {
  if (!role) throw new ErreurJeton('espace_introuvable', 404);
  const admin = role === 'owner' || role === 'admin';
  if (!admin && demandes.some((p) => p !== 'coffre:lecture')) throw new ErreurJeton('role_insuffisant', 403);
  return [...demandes];
}

export async function emettreJetonCoffre(p: PortsJeton, d: Demandeur, demandes: readonly Portee[], env: NodeJS.ProcessEnv = process.env, maintenant = Date.now()): Promise<JetonEmis> {
  verifierPortees(demandes);
  if (!(await p.espaces.tenantVivant(d.tenantId))) throw new ErreurJeton('espace_introuvable', 404);

  let portees: Portee[];
  let sujet: 'personne' | 'service';
  let sub: string;
  let app: string | undefined;
  if (d.kind === 'ecran') {
    portees = porteesEcran(await p.espaces.role(d.tenantId, d.hubUserId), demandes);
    sujet = 'personne';
    sub = d.hubUserId;
  } else if (d.kind === 'app') {
    if (!Object.hasOwn(APPS_FOURNISSEURS, d.app)) throw new ErreurJeton('app_inconnue', 400);
    if (demandes.some((x) => x !== 'coffre:lecture')) throw new ErreurJeton('portee_refusee', 403);
    portees = ['coffre:lecture'];
    sujet = 'service';
    sub = `app:${d.app}`;
    app = d.app;
  } else {
    const permises = await p.comptes.portees(d.tenantId, d.compte);
    if (!permises) throw new ErreurJeton('compte_inactif', 403);
    if (demandes.some((x) => permises.indexOf(x) < 0)) throw new ErreurJeton('portee_refusee', 403);
    portees = [...demandes];
    sujet = 'service';
    sub = d.compte;
  }

  if (!(await cleSignature(env))) throw new ErreurJeton('cle_absente', 503);
  const emisS = Math.floor(maintenant / 1000);
  const claims: Record<string, unknown> = { veridian_org: d.tenantId, scope: portees, veridian_sujet: sujet };
  if (app !== undefined) claims.app = app;
  const jeton = await signerJetonCoffre({ sub, claims, emisS, ttlS: DUREE_JETON_S }, env);
  return { jeton, expireLe: new Date((emisS + DUREE_JETON_S) * 1000).toISOString(), portees };
}

/**
 * Compte de service (VER-283) : jeton d'audience `coffre` obtenu par échange RFC 8693. Les droits du compte sont
 * vérifiés ici avant l'échange ; l'échange lui-même est derrière `echangeur`.
 */
export async function jetonServiceParEchange(
  p: PortsJeton,
  a: { jetonSujet: string; tenantId: string; compte: string; portees: readonly Portee[] },
  echangeur: EchangeurRfc8693 = echangeurRfc8693,
): Promise<string> {
  verifierPortees(a.portees);
  if (!(await p.espaces.tenantVivant(a.tenantId))) throw new ErreurJeton('espace_introuvable', 404);
  const permises = await p.comptes.portees(a.tenantId, a.compte);
  if (!permises || a.portees.some((x) => permises.indexOf(x) < 0)) throw new ErreurJeton('compte_inactif', 403);
  return echangeur.echanger({ jetonSujet: a.jetonSujet, audience: AUDIENCE_COFFRE, portees: [...a.portees], tenantId: a.tenantId });
}
