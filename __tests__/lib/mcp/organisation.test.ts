/**
 * Outils d'organisation de la porte (hub.organisation_*, hub.invitation_revoquer) : mêmes fonctions de lib/ que l'écran, mêmes droits.
 * Membre refusé là où l'écran le refuse, propriétaire et admin acceptés, autre organisation refusée, compte de service refusé.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const roleAuHub = vi.fn();
const reglerOrganisation = vi.fn();
const listerComptes = vi.fn();
const revoquerCompte = vi.fn();
const revoquerInvitation = vi.fn();

vi.mock('@/lib/delegation/interrupteur', () => ({ roleAuHub: (...a: unknown[]) => roleAuHub(...a) }));
vi.mock('@/lib/organisations/reglage', async (importe) => ({
  ...(await importe<typeof import('@/lib/organisations/reglage')>()),
  reglerOrganisation: (...a: unknown[]) => reglerOrganisation(...a),
}));
vi.mock('@/lib/mcp/comptes-service', () => ({
  listerComptes: (...a: unknown[]) => listerComptes(...a),
  revoquerCompte: (...a: unknown[]) => revoquerCompte(...a),
}));
vi.mock('@/lib/invitations/revoquer', () => ({ revoquerInvitation: (...a: unknown[]) => revoquerInvitation(...a) }));

import { familleReservee } from '@/lib/mcp/reserves';
import { estOrganisation, jouerOrganisation, OUTILS_ORGANISATION } from '@/lib/mcp/outils-hub/organisation';
import type { Appelant } from '@/lib/mcp/oauth';

const MOI = '11111111-2222-3333-4444-555555555555';
const ORG = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const AUTRE = 'ffffffff-0000-1111-2222-333333333333';
const COMPTE = '99999999-8888-4777-8666-555555555555';
const qui = { hubUserId: MOI, clientId: 'mcpc_test', scope: 'veridian', email: 'moi@exemple.fr', name: 'Moi', userId: 'u1', preuve: { par: 'jeton', orgs: [] } } as unknown as Appelant;
const service = { ...qui, hubUserId: 'service:abc', email: '', service: { compteId: 'abc', tenantId: ORG, scopes: [] } } as unknown as Appelant;
const db = {} as never;

const texteDe = (r: { content: { text: string }[] }) => JSON.parse(r.content[0].text);

beforeEach(() => {
  vi.clearAllMocks();
  roleAuHub.mockResolvedValue('member');
  reglerOrganisation.mockResolvedValue({ emissions: [{ etat: 'applique' }], retraits: [] });
  listerComptes.mockResolvedValue([{ id: COMPTE, nom: 'sonde' }]);
  revoquerCompte.mockResolvedValue(true);
  revoquerInvitation.mockResolvedValue({ ok: true, invitation: { id: 'inv1', expiresAt: new Date('2026-12-20T00:00:00Z') }, alreadyInactive: false });
});

describe('registre des outils', () => {
  it('chaque outil est hub.<nom>, unique, avec une description et des annotations', () => {
    const noms = OUTILS_ORGANISATION.map((o) => o.nom);
    expect(new Set(noms).size).toBe(noms.length);
    for (const o of OUTILS_ORGANISATION) {
      expect(o.nom.startsWith('hub.')).toBe(true);
      expect(o.app).toBe('hub');
      expect(o.description.length).toBeGreaterThan(40);
      expect(o.annotations).toBeDefined();
      expect(estOrganisation(o.nom)).toBe(true);
    }
  });

  it('lecture et destructif exacts', () => {
    const par = (n: string) => OUTILS_ORGANISATION.find((o) => o.nom === n)!.annotations;
    expect(par('hub.organisation_comptes_service')).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(par('hub.organisation_regler')).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(par('hub.organisation_compte_service_revoquer')).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(par('hub.invitation_revoquer')).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  it("un geste d'administration n'est jamais jouable par un programme (familleReservee)", () => {
    for (const o of OUTILS_ORGANISATION.filter((x) => x.annotations?.readOnlyHint !== true)) {
      expect(familleReservee(o as never), o.nom).not.toBeNull();
    }
  });
});

describe('hub.organisation_regler (écran : propriétaire ou admin)', () => {
  it('membre refusé, rien n\'est réglé', async () => {
    roleAuHub.mockResolvedValue('member');
    const r = await jouerOrganisation('hub.organisation_regler', { db, qui, tenantId: ORG, params: { nom_affiche: 'Nouveau' } });
    expect(r.isError).toBe(true);
    expect(reglerOrganisation).not.toHaveBeenCalled();
  });

  it("propriétaire accepté : même fonction que l'écran, acteur comme l'écran", async () => {
    roleAuHub.mockResolvedValue('owner');
    const r = await jouerOrganisation('hub.organisation_regler', { db, qui, tenantId: ORG, params: { nom_affiche: 'Nouveau', couleur_primaire: '#112233' } });
    expect(r.isError).toBeFalsy();
    expect(reglerOrganisation).toHaveBeenCalledWith(db, expect.objectContaining({ tenantId: ORG, acteur: `user:${MOI}`, reglage: expect.objectContaining({ nom_affiche: 'Nouveau', couleur_primaire: '#112233' }) }));
    expect(texteDe(r)).toMatchObject({ resultat: 'enregistre' });
  });

  it('admin accepté', async () => {
    roleAuHub.mockResolvedValue('admin');
    const r = await jouerOrganisation('hub.organisation_regler', { db, qui, tenantId: ORG, params: { nom_affiche: 'X' } });
    expect(r.isError).toBeFalsy();
  });

  it("organisation d'un autre : refusée, sans appel", async () => {
    roleAuHub.mockImplementation(async (_d: unknown, t: string) => (t === AUTRE ? null : 'owner'));
    const r = await jouerOrganisation('hub.organisation_regler', { db, qui, tenantId: AUTRE, params: { nom_affiche: 'X' } });
    expect(r.isError).toBe(true);
    expect(reglerOrganisation).not.toHaveBeenCalled();
  });

  it("couleur hors format refusée comme par l'écran", async () => {
    roleAuHub.mockResolvedValue('owner');
    const r = await jouerOrganisation('hub.organisation_regler', { db, qui, tenantId: ORG, params: { couleur_primaire: 'rouge' } });
    expect(r.isError).toBe(true);
    expect(reglerOrganisation).not.toHaveBeenCalled();
  });

  it('compte de service refusé', async () => {
    roleAuHub.mockResolvedValue('owner');
    const r = await jouerOrganisation('hub.organisation_regler', { db, qui: service, tenantId: ORG, params: { nom_affiche: 'X' } });
    expect(r.isError).toBe(true);
    expect(reglerOrganisation).not.toHaveBeenCalled();
  });

  it("sans espace choisi : demande l'espace, n'agit pas", async () => {
    roleAuHub.mockResolvedValue('owner');
    const r = await jouerOrganisation('hub.organisation_regler', { db, qui, tenantId: undefined, params: { nom_affiche: 'X' } });
    expect(r.isError).toBe(true);
    expect(reglerOrganisation).not.toHaveBeenCalled();
  });
});

describe('hub.organisation_comptes_service (lecture, propriétaire ou admin)', () => {
  it('membre refusé, aucune liste', async () => {
    roleAuHub.mockResolvedValue('member');
    const r = await jouerOrganisation('hub.organisation_comptes_service', { db, qui, tenantId: ORG, params: {} });
    expect(r.isError).toBe(true);
    expect(listerComptes).not.toHaveBeenCalled();
  });

  it("admin accepté : liste de l'organisation seulement", async () => {
    roleAuHub.mockResolvedValue('admin');
    const r = await jouerOrganisation('hub.organisation_comptes_service', { db, qui, tenantId: ORG, params: {} });
    expect(r.isError).toBeFalsy();
    expect(listerComptes).toHaveBeenCalledWith(db, ORG);
    expect(texteDe(r).comptes[0].id).toBe(COMPTE);
  });

  it('compte de service refusé', async () => {
    roleAuHub.mockResolvedValue('owner');
    const r = await jouerOrganisation('hub.organisation_comptes_service', { db, qui: service, tenantId: ORG, params: {} });
    expect(r.isError).toBe(true);
  });
});

describe('hub.organisation_compte_service_revoquer', () => {
  it('membre refusé, rien révoqué', async () => {
    roleAuHub.mockResolvedValue('member');
    const r = await jouerOrganisation('hub.organisation_compte_service_revoquer', { db, qui, tenantId: ORG, params: { id: COMPTE } });
    expect(r.isError).toBe(true);
    expect(revoquerCompte).not.toHaveBeenCalled();
  });

  it('propriétaire : révoque dans son organisation, acteur = la personne', async () => {
    roleAuHub.mockResolvedValue('owner');
    const r = await jouerOrganisation('hub.organisation_compte_service_revoquer', { db, qui, tenantId: ORG, params: { id: COMPTE } });
    expect(r.isError).toBeFalsy();
    expect(revoquerCompte).toHaveBeenCalledWith(db, { id: COMPTE, tenantId: ORG, acteur: MOI });
  });

  it('identifiant non uuid refusé', async () => {
    roleAuHub.mockResolvedValue('owner');
    const r = await jouerOrganisation('hub.organisation_compte_service_revoquer', { db, qui, tenantId: ORG, params: { id: 'x' } });
    expect(r.isError).toBe(true);
    expect(revoquerCompte).not.toHaveBeenCalled();
  });

  it('compte introuvable dans cette organisation : erreur, pas de succès', async () => {
    roleAuHub.mockResolvedValue('owner');
    revoquerCompte.mockResolvedValue(false);
    const r = await jouerOrganisation('hub.organisation_compte_service_revoquer', { db, qui, tenantId: ORG, params: { id: COMPTE } });
    expect(r.isError).toBe(true);
  });
});

describe("hub.invitation_revoquer (l'inviteur seulement, comme l'écran)", () => {
  it("appelle la fonction de l'écran avec la personne comme inviteur", async () => {
    const r = await jouerOrganisation('hub.invitation_revoquer', { db, qui, tenantId: undefined, params: { id: 'inv1' } });
    expect(r.isError).toBeFalsy();
    expect(revoquerInvitation).toHaveBeenCalledWith(db, { invitationId: 'inv1', inviterUserId: 'u1', inviterEmail: 'moi@exemple.fr' });
  });

  it('compte de service refusé', async () => {
    const r = await jouerOrganisation('hub.invitation_revoquer', { db, qui: service, tenantId: undefined, params: { id: 'inv1' } });
    expect(r.isError).toBe(true);
    expect(revoquerInvitation).not.toHaveBeenCalled();
  });

  it("refus de l'écran (pas l'inviteur) rendu tel quel", async () => {
    revoquerInvitation.mockResolvedValue({ ok: false, code: 'forbidden' });
    const r = await jouerOrganisation('hub.invitation_revoquer', { db, qui, tenantId: undefined, params: { id: 'inv1' } });
    expect(r.isError).toBe(true);
    expect(texteDe(r)).toMatchObject({ refus: 'forbidden' });
  });
});
