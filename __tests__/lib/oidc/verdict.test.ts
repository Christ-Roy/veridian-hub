/**
 * Verdict rendu à hub-oidc (docs/OIDC-FOURNISSEUR.md). Les vraies règles du Hub tournent ici (`fermees`, `organisationsPourRebond`,
 * `preuveDeSession`) sur une base en mémoire : non connecté, révoqué par `authAt`, emprunt, compte supprimé, non prouvé, organisation
 * fermée exclue de `orgs`, suspendue exclue. Contrôle positif : la même organisation, prouvée par son fournisseur, s'ouvre.
 */
import { describe, expect, it } from 'vitest';

import { verdictDeCompte, verdictDeSession, type DbVerdict } from '@/lib/oidc/verdict';

const MOI = '11111111-1111-4111-8111-111111111111';
const T = 1_764_400_000; // secondes
const env = { ROLE_PORTE: 'tous' } as NodeJS.ProcessEnv;

type Tenant = { id: string; name: string; slug: string; userId: string; status: string; deletedAt: Date | null; createdAt: Date; metadata: unknown };
type Etat = {
  user: { id: string; supabaseUserId: string | null; email: string; emailVerified: Date | null; name: string | null; sessionsValidAfter: Date | null } | null;
  tenants: Tenant[];
  membres: { tenantId: string; userId: string; role: string; deletedAt: null; roleLe: Date | null; joinedAt: Date }[];
  obligatoires: string[];
  idp: Record<string, { id: string; issuer: string; alias: string | null; actif: boolean; sessionJours: number | null }>;
  relies: string[]; // idp ids liés au compte
  noms: Record<string, string>;
};

function base(m: Partial<Etat> = {}): Etat {
  return {
    user: { id: 'cuid-1', supabaseUserId: MOI, email: 'personne@example.test', emailVerified: new Date(0), name: 'Personne', sessionsValidAfter: null },
    tenants: [
      { id: 't-sien', name: 'Sienne', slug: 'sienne', userId: MOI, status: 'active', deletedAt: null, createdAt: new Date(1), metadata: null },
      { id: 't-oblig', name: 'Obligatoire SA', slug: 'oblig', userId: 'autre', status: 'active', deletedAt: null, createdAt: new Date(2), metadata: null },
      { id: 't-susp', name: 'Suspendue', slug: 'susp', userId: 'autre', status: 'suspended', deletedAt: null, createdAt: new Date(3), metadata: null },
    ],
    membres: [
      { tenantId: 't-oblig', userId: MOI, role: 'admin', deletedAt: null, roleLe: null, joinedAt: new Date(5) },
      { tenantId: 't-susp', userId: MOI, role: 'member', deletedAt: null, roleLe: null, joinedAt: new Date(5) },
    ],
    obligatoires: ['t-oblig'],
    idp: { 't-oblig': { id: 'idp-1', issuer: 'https://login.example.test', alias: 'oblig-sso', actif: true, sessionJours: null } },
    relies: ['idp-1'],
    noms: { 't-sien': 'Sienne (affichée)' },
    ...m,
  };
}

const dans = (v: unknown, x: string) => !v || typeof v !== 'object' || !('in' in (v as object)) || ((v as { in: string[] }).in).includes(x);

function db(e: Etat): DbVerdict {
  const tenantsFiltres = (where: { id?: unknown; userId?: string; status?: { notIn: string[] }; deletedAt?: null; OR?: Array<{ userId?: string; id?: unknown }> }) =>
    e.tenants.filter((t) =>
      (where.deletedAt !== null || t.deletedAt === null) &&
      (where.userId === undefined || t.userId === where.userId) &&
      (typeof where.id === 'string' ? t.id === where.id : dans(where.id, t.id)) &&
      (!where.status || !where.status.notIn.includes(t.status)) &&
      (!where.OR || where.OR.some((o) => (o.userId !== undefined ? t.userId === o.userId : dans(o.id, t.id)))));
  const fake = {
    user: {
      findUnique: async ({ where }: { where: { id: string } }) => (e.user && e.user.id === where.id ? e.user : null),
      findFirst: async ({ where }: { where: { supabaseUserId: string } }) => (e.user && e.user.supabaseUserId === where.supabaseUserId ? e.user : null),
    },
    tenantConnexion: { findMany: async () => e.obligatoires.map((tenantId) => ({ tenantId })) },
    tenantMember: { findMany: async ({ where }: { where: { userId: string; tenantId?: unknown } }) => e.membres.filter((m) => m.userId === where.userId && dans(where.tenantId, m.tenantId)) },
    tenant: { findMany: async ({ where }: { where: never }) => tenantsFiltres(where) },
    tenantIdp: { findUnique: async ({ where }: { where: { tenantId: string } }) => e.idp[where.tenantId] ?? null },
    account: { findFirst: async ({ where }: { where: { provider: string } }) => (e.relies.some((i) => where.provider === `org:${i}`) ? { id: 'acc' } : null) },
    connexionExemption: { findUnique: async () => null },
    connexionPreuve: { findUnique: async () => null },
    organisation: {
      findUnique: async ({ where }: { where: { tenantId: string } }) => (e.noms[where.tenantId] ? { nomAffiche: e.noms[where.tenantId] } : null),
      findMany: async ({ where }: { where: { tenantId: { in: string[] } } }) => where.tenantId.in.filter((id) => e.noms[id]).map((tenantId) => ({ tenantId, nomAffiche: e.noms[tenantId] })),
    },
  };
  return fake as unknown as DbVerdict;
}

const session = (u: Record<string, unknown> = {}) => ({ user: { id: 'cuid-1', authAt: T, ...u } });

describe('verdict de session (POST /api/oidc/interne/session)', () => {
  it('non connecté : aucune session, ou une session sans identifiant', async () => {
    expect(await verdictDeSession(db(base()), null, env)).toEqual({ connecte: false });
    expect(await verdictDeSession(db(base()), { user: {} }, env)).toEqual({ connecte: false });
  });

  it('connecté et prouvé : identité, auth_time, rôle porté, organisation fermée hors de orgs', async () => {
    const v = await verdictDeSession(db(base()), session(), env);
    expect(v).toEqual({
      connecte: true,
      hub_user_id: MOI,
      email: 'personne@example.test',
      email_verified: true,
      nom: 'Personne',
      auth_time: T,
      orgs: [{ id: 't-sien', nom: 'Sienne (affichée)', role: 'owner' }],
      orgs_fermees: [{ id: 't-oblig', porte: 'oblig-sso' }],
    });
  });

  it('session hors fédération → pas d’amr (jamais deviné : mot de passe, Google, One Tap ou code)', async () => {
    const v = await verdictDeSession(db(base()), session(), env);
    expect(v.connecte).toBe(true);
    expect(v).not.toHaveProperty('amr');
    expect(JSON.parse(JSON.stringify(v))).not.toHaveProperty('amr');
  });

  it('contrôle positif : la même organisation, ouverte par son fournisseur dans CETTE session, est dans orgs avec son rôle', async () => {
    const v = await verdictDeSession(db(base()), session({ federe: true, federeOrg: 't-oblig' }), env);
    expect(v.connecte && v.orgs).toEqual([
      { id: 't-sien', nom: 'Sienne (affichée)', role: 'owner' },
      { id: 't-oblig', nom: 'Obligatoire SA', role: 'admin' },
    ]);
    expect(v.connecte && v.orgs_fermees).toEqual([]);
    expect(v.connecte && v.amr).toEqual(['fed']);
  });

  it('organisation suspendue : ni dans orgs ni comptée ouverte', async () => {
    const v = await verdictDeSession(db(base({ obligatoires: [] })), session(), env);
    expect(v.connecte && v.orgs.map((o) => o.id)).toEqual(['t-sien', 't-oblig']);
  });

  it('révoquée par authAt (sessions_valid_after après la connexion) : non connecté ; avant : connecté', async () => {
    expect(await verdictDeSession(db(base({ user: { ...base().user!, sessionsValidAfter: new Date((T + 1) * 1000) } })), session(), env)).toEqual({ connecte: false });
    expect((await verdictDeSession(db(base({ user: { ...base().user!, sessionsValidAfter: new Date((T - 1) * 1000) } })), session(), env)).connecte).toBe(true);
  });

  it('révocation posée et jeton sans authAt : non connecté (jamais iat)', async () => {
    const e = base({ user: { ...base().user!, sessionsValidAfter: new Date(1000) } });
    expect(await verdictDeSession(db(e), { user: { id: 'cuid-1', iat: T } as never }, env)).toEqual({ connecte: false });
  });

  it('emprunt (impersonated) : non connecté, même compte prouvé', async () => {
    expect(await verdictDeSession(db(base()), session({ impersonated: true }), env)).toEqual({ connecte: false });
  });

  it('compte supprimé, ou sans hub_user_id : non connecté', async () => {
    expect(await verdictDeSession(db(base({ user: null })), session(), env)).toEqual({ connecte: false });
    expect(await verdictDeSession(db(base({ user: { ...base().user!, supabaseUserId: null } })), session(), env)).toEqual({ connecte: false });
  });

  it('adresse non prouvée : connecté, email_verified faux (hub-oidc n’émet aucun code)', async () => {
    const v = await verdictDeSession(db(base({ user: { ...base().user!, emailVerified: null } })), session(), env);
    expect(v).toMatchObject({ connecte: true, email_verified: false });
  });

  it('ROLE_PORTE fermé (parente, 12/12) : toutes ses organisations sont listées ; le rôle n\'est porté que pour le PROPRIÉTAIRE', async () => {
    const v = await verdictDeSession(db(base()), session(), {} as NodeJS.ProcessEnv);
    // t-oblig (admin) reste hors de orgs : la connexion obligatoire la ferme sans preuve de son fournisseur.
    expect(v.connecte && v.orgs.map((o) => [o.id, o.role])).toEqual([['t-sien', 'owner']]);
  });
  it('ROLE_PORTE fermé : un simple membre voit l\'organisation dans orgs (l\'appartenance), SANS rôle (la porte du rôle reste fermée)', async () => {
    const autre = { id: 't-autre', name: 'Autre', slug: 'autre', userId: 'quelqu-un', status: 'active', deletedAt: null, createdAt: new Date(4), metadata: null };
    const e = base({ tenants: [...base().tenants, autre], membres: [...base().membres, { tenantId: 't-autre', userId: MOI, role: 'member', deletedAt: null, roleLe: null, joinedAt: new Date(6) }] });
    const v = await verdictDeSession(db(e), session(), {} as NodeJS.ProcessEnv);
    const autreVue = v.connecte ? v.orgs.find((o) => o.id === 't-autre') : undefined;
    expect(autreVue).toEqual({ id: 't-autre', nom: 'Autre' });
    expect(autreVue && 'role' in autreVue).toBe(false);
  });
  it('propriétaire d\'une organisation suspendue ou supprimée : jamais dans le jeton', async () => {
    const e = base({ tenants: [{ ...base().tenants[0], status: 'suspended' }, ...base().tenants.slice(1)] });
    const v = await verdictDeSession(db(e), session(), {} as NodeJS.ProcessEnv);
    expect(v.connecte && v.orgs).toEqual([]);
  });

  it('une lecture ratée lève : jamais un verdict ouvert par erreur', async () => {
    const d = db(base());
    (d as unknown as { tenantConnexion: { findMany: () => Promise<never> } }).tenantConnexion.findMany = async () => { throw new Error('base'); };
    await expect(verdictDeSession(d, session(), env)).rejects.toThrow('base');
  });
});

describe('verdict de compte (POST /api/oidc/interne/compte)', () => {
  it('compte existant : mêmes champs, sans session (auth_time nul, pas d’amr), preuve = dernier passage', async () => {
    const v = await verdictDeCompte(db(base()), MOI, env);
    expect(v).toMatchObject({ connecte: true, hub_user_id: MOI, auth_time: null, orgs_fermees: [{ id: 't-oblig', porte: 'oblig-sso' }] });
    expect(v).not.toHaveProperty('amr');
    expect(v.connecte && v.orgs.map((o) => o.id)).toEqual(['t-sien']);
  });

  it('compte supprimé ou inconnu : non connecté', async () => {
    expect(await verdictDeCompte(db(base({ user: null })), MOI, env)).toEqual({ connecte: false });
    expect(await verdictDeCompte(db(base()), '22222222-2222-4222-8222-222222222222', env)).toEqual({ connecte: false });
  });
});
