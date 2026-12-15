/**
 * Gestes d'organisation ouverts à la porte MCP (`veridian hub <outil>`, docs/CONTRAT-CLI.md §7). Chaque outil appelle LA MÊME fonction de lib/
 * que la route de l'écran, avec les mêmes droits : propriétaire ou admin de l'organisation (roleAuHub), organisation vivante (la porte ne
 * passe que par les espaces vivants), compte de service refusé. Les routes qui restent à l'écran sont dans cli/exemptions.tsv avec leur motif.
 */
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';

import type { Outil } from '@/lib/mcp/catalogue';
import { listerComptes, revoquerCompte } from '@/lib/mcp/comptes-service';
import type { Appelant } from '@/lib/mcp/oauth';
import type { Contenu } from '@/lib/mcp/programme';
import { roleAuHub } from '@/lib/delegation/interrupteur';
import { revoquerInvitation } from '@/lib/invitations/revoquer';
import { TYPES } from '@/lib/organisations/document';
import { Reglage, reglerOrganisation } from '@/lib/organisations/reglage';

export type ContexteOrganisation = {
  db: PrismaClient;
  qui: Appelant;
  /** L'espace visé (l'organisation), résolu par la porte ; absent si le compte en a plusieurs et qu'aucun n'est choisi. */
  tenantId?: string;
  params: Record<string, unknown>;
};

const texte = (v: unknown, erreur = false): Contenu => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v) }], ...(erreur ? { isError: true } : {}) });

const COULEUR_SCHEMA = { type: ['string', 'null'], pattern: '^#[0-9a-fA-F]{6}$', description: 'Couleur hexadécimale #RRGGBB, ou null pour la retirer.' };
const UUID = z.string().uuid();

export const OUTILS_ORGANISATION: Outil[] = [
  {
    nom: 'hub.organisation_regler',
    app: 'hub',
    local: 'organisation_regler',
    description:
      "Régler mon organisation : type (individuel ou organisation), nom affiché, couleurs de marque. Même geste que /dashboard/organisation, sans le logo (il se pose à l'écran). " +
      'Propriétaire ou admin seulement. Les apps ouvertes et leurs réglages restent à l\'opérateur Veridian.',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: [...TYPES], description: 'Type de l\'organisation.' },
        nom_affiche: { type: ['string', 'null'], maxLength: 80, description: 'Nom affiché dans les apps, ou null pour le retirer.' },
        couleur_primaire: COULEUR_SCHEMA,
        couleur_accent: COULEUR_SCHEMA,
      },
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    nom: 'hub.organisation_comptes_service',
    app: 'hub',
    local: 'organisation_comptes_service',
    description:
      "Lister les comptes de service de mon organisation (nom, identifiant client, portées, création, dernier usage). Jamais de secret. Propriétaire ou admin seulement.",
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    nom: 'hub.organisation_compte_service_revoquer',
    app: 'hub',
    local: 'organisation_compte_service_revoquer',
    description:
      "Révoquer un compte de service de mon organisation : ses jetons ne passent plus, immédiatement. Une ligne d'audit par révocation. Propriétaire ou admin seulement.",
    inputSchema: { type: 'object', properties: { id: { type: 'string', format: 'uuid', description: 'Identifiant du compte, tel que listé par hub.organisation_comptes_service.' } }, required: ['id'] },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
  {
    nom: 'hub.invitation_revoquer',
    app: 'hub',
    local: 'invitation_revoquer',
    description:
      "Révoquer une invitation que j'ai envoyée à une autre app (elle expire aussitôt). Seul celui qui l'a envoyée peut la révoquer. Une invitation déjà acceptée ne se révoque pas.",
    inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'Identifiant de l\'invitation.' } }, required: ['id'] },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
];

const NOMS = new Set(OUTILS_ORGANISATION.map((o) => o.nom));
export const estOrganisation = (nom: string): boolean => NOMS.has(nom);

/** Propriétaire ou admin de l'organisation visée : même règle que `gardeOrganisation` (comptes-service-http) et que l'écran. */
async function gardeOrganisation(c: ContexteOrganisation): Promise<Contenu | null> {
  if (c.qui.service) return texte("Un compte de service ne gère pas une organisation : cela se fait par une personne propriétaire ou admin.", true);
  if (!c.tenantId) return texte("Préciser espace=<slug> : l'organisation à gérer (voir hub.mon_compte).", true);
  const role = await roleAuHub(c.db, c.tenantId, c.qui.hubUserId);
  if (role !== 'owner' && role !== 'admin') return texte('Propriétaire ou admin de cette organisation seulement.', true);
  return null;
}

async function regler(c: ContexteOrganisation): Promise<Contenu> {
  const refus = await gardeOrganisation(c);
  if (refus) return refus;
  const p = c.params;
  const champs = { type: p.type, nom_affiche: p.nom_affiche, couleur_primaire: p.couleur_primaire, couleur_accent: p.couleur_accent };
  const reglage = Reglage.safeParse(Object.fromEntries(Object.entries(champs).filter(([, v]) => v !== undefined)));
  if (!reglage.success) return texte({ refus: 'format_refuse', detail: reglage.error.issues.map((i) => i.path.join('.') || i.message) }, true);
  const r = await reglerOrganisation(c.db, { tenantId: c.tenantId!, reglage: reglage.data, acteur: `user:${c.qui.hubUserId}` });
  if ('refus' in r) return texte({ refus: r.refus }, true);
  const complet = r.emissions.every((e) => e.etat === 'applique') && r.retraits.every((x) => x.etat === 'retire' || x.etat === 'absent');
  return texte({ resultat: complet ? 'enregistre' : 'partiel', emissions: r.emissions, retraits: r.retraits });
}

async function comptesService(c: ContexteOrganisation): Promise<Contenu> {
  const refus = await gardeOrganisation(c);
  if (refus) return refus;
  return texte({ comptes: await listerComptes(c.db, c.tenantId!) });
}

async function revoquerCompteService(c: ContexteOrganisation): Promise<Contenu> {
  const refus = await gardeOrganisation(c);
  if (refus) return refus;
  const id = UUID.safeParse(c.params.id);
  if (!id.success) return texte("id : l'identifiant du compte (uuid), tel que listé par hub.organisation_comptes_service.", true);
  const ok = await revoquerCompte(c.db, { id: id.data, tenantId: c.tenantId!, acteur: c.qui.hubUserId });
  if (!ok) return texte({ refus: 'compte_introuvable' }, true);
  return texte({ revoque: true, id: id.data });
}

async function revoquerInvit(c: ContexteOrganisation): Promise<Contenu> {
  if (c.qui.service) return texte("Un compte de service n'envoie ni ne révoque d'invitation.", true);
  const id = typeof c.params.id === 'string' ? c.params.id : '';
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) return texte("id : l'identifiant de l'invitation.", true);
  const r = await revoquerInvitation(c.db, { invitationId: id, inviterUserId: c.qui.userId, inviterEmail: c.qui.email });
  if (!r.ok) return texte({ refus: r.code }, true);
  return texte({ ok: true, invitation_id: r.invitation.id, already_inactive: r.alreadyInactive, expires_at: r.invitation.expiresAt.toISOString() });
}

/** Joue un outil d'organisation. Appelé seulement pour un nom de `estOrganisation`. */
export async function jouerOrganisation(nom: string, c: ContexteOrganisation): Promise<Contenu> {
  switch (nom) {
    case 'hub.organisation_regler':
      return regler(c);
    case 'hub.organisation_comptes_service':
      return comptesService(c);
    case 'hub.organisation_compte_service_revoquer':
      return revoquerCompteService(c);
    case 'hub.invitation_revoquer':
      return revoquerInvit(c);
    default:
      return texte(`${nom} n'est pas un outil d'organisation.`, true);
  }
}
