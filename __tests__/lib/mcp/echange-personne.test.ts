// @vitest-environment node
// Échange RFC 8693 d'une PERSONNE (13/12, bug bloquant : « application non ouverte à ce compte dans ses organisations » pour tout le
// monde sur Notifuse et Prospection). La VRAIE règle d'accès (lib/tenant-apps/acces.ts) tourne sur une fausse base qui applique les
// filtres : membre d'une organisation vivante qui porte l'app → jeton à son nom ; hors de l'organisation, coupure, organisation
// supprimée → refus. L'audience `crm` (contrat) se lit sous la clé du registre `twenty`.
import { decodeJwt } from 'jose';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ acces: null as null | { hubUserId: string; email: string; clientId: string; preuve: Record<string, unknown> } }));

vi.mock('@/lib/mcp/oauth', async (orig) => ({ ...(await orig<typeof import('@/lib/mcp/oauth')>()), verifierAcces: async () => m.acces }));
vi.mock('@/lib/federation/obligation', () => ({ fermees: async () => [] }));

import { echangerPourApp } from '@/lib/mcp/echange';

type Monde = {
  lignes?: { userId: string; appKey: string; enabled: boolean }[];
  tenants?: { id: string; userId: string; status?: string; deletedAt?: Date | null; metadata?: unknown; notifuseWorkspaceSlug?: string | null }[];
  membres?: { userId: string; tenantId: string }[];
  orgs?: { tenantId: string; modules: string[] }[];
};
const REGISTRE = ['notifuse', 'prospection', 'twenty', 'analytics', 'academy', 'builder'];

function db(w: Monde) {
  return {
    mcpApp: { findUnique: async ({ where }: { where: { appKey: string } }) => (REGISTRE.includes(where.appKey) ? { appKey: where.appKey, enabled: true } : null) },
    oauthToken: { findUnique: async () => ({ expiresAt: new Date(Date.now() + 600_000) }) },
    auditLog: { create: async (x: unknown) => x },
    tenantApp: { findMany: async ({ where }: { where: { userId: string; appKey?: { in: string[] } } }) => (w.lignes ?? []).filter((l) => l.userId === where.userId && (!where.appKey || where.appKey.in.includes(l.appKey))) },
    tenantMember: { findMany: async ({ where }: { where: { userId: string; tenantId?: string } }) => (w.membres ?? []).filter((x) => x.userId === where.userId && (!where.tenantId || x.tenantId === where.tenantId)) },
    tenant: {
      findMany: async ({ where }: { where: { status?: { notIn: string[] }; OR: ({ userId: string } | { id: { in: string[] } })[]; id?: string } }) =>
        (w.tenants ?? []).filter((t) => !t.deletedAt && !(where.status?.notIn ?? []).includes(t.status ?? 'active') && where.OR.some((c) => ('userId' in c ? t.userId === c.userId : c.id.in.includes(t.id))) && (!where.id || t.id === where.id)),
    },
    organisation: { findMany: async ({ where }: { where: { tenantId: { in: string[] } } }) => (w.orgs ?? []).filter((o) => where.tenantId.in.includes(o.tenantId)) },
  } as never;
}

const ROBERT = 'hub-robert';
const plomberie: Monde = { tenants: [{ id: 'org-p', userId: 'hub-guilhem', metadata: {} }], membres: [{ userId: ROBERT, tenantId: 'org-p' }], orgs: [{ tenantId: 'org-p', modules: ['notifuse', 'prospection', 'crm'] }] };
const demande = (audience: string) => ({ subject_token: 'mcpt_x', subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', audience });

beforeAll(async () => {
  const { generateKeyPair, exportJWK } = await import('jose');
  const { privateKey } = await generateKeyPair('ES256', { extractable: true });
  process.env.MCP_SIGNING_JWK = JSON.stringify({ ...(await exportJWK(privateKey)), kid: 'k', alg: 'ES256', use: 'sig' });
  process.env.AUTH_URL = 'https://app.veridian.site';
});
beforeEach(() => { m.acces = { hubUserId: ROBERT, email: 'robert@veridian.site', clientId: 'cli', preuve: {} }; });

describe('échange d\'une personne : les apps de ses organisations', () => {
  it.each(['notifuse', 'prospection', 'crm'])('membre de l\'organisation qui porte %s : jeton à SON nom, ses portées', async (app) => {
    const r = await echangerPourApp(db(plomberie), demande(app));
    const c = decodeJwt(r.access_token);
    expect([c.sub, c.aud, r.scope]).toEqual([ROBERT, app, `apps:lecture:${app} apps:ecriture:${app}`]);
  });

  it('une personne hors de l\'organisation : refusée', async () => {
    m.acces = { hubUserId: 'etranger', email: 'x@exemple.fr', clientId: 'cli', preuve: {} };
    await expect(echangerPourApp(db(plomberie), demande('notifuse'))).rejects.toThrow(/non ouverte/);
  });

  it('coupure explicite de la personne : refusée malgré le module', async () => {
    await expect(echangerPourApp(db({ ...plomberie, lignes: [{ userId: ROBERT, appKey: 'notifuse', enabled: false }] }), demande('notifuse'))).rejects.toThrow(/non ouverte/);
  });

  it('organisation supprimée : refusée', async () => {
    await expect(echangerPourApp(db({ ...plomberie, tenants: [{ id: 'org-p', userId: 'hub-guilhem', deletedAt: new Date() }] }), demande('prospection'))).rejects.toThrow(/non ouverte/);
  });

  it('son propre espace Notifuse noté suffit, sans module', async () => {
    const r = await echangerPourApp(db({ tenants: [{ id: 't-r', userId: ROBERT, notifuseWorkspaceSlug: 'robertbrunon' }] }), demande('notifuse'));
    expect(decodeJwt(r.access_token).sub).toBe(ROBERT);
  });
});

/** Organisation visée (`veridian_org`, en-tête standard `X-Veridian-Org` côté app, décision de la parente du 13/12). */
describe('échange d\'une personne : organisation visée', () => {
  const ORG = '97bca36b-7881-47ae-83e4-d3e47c4ecebf';
  const AUTRE = '11111111-1111-4111-8111-111111111111';
  const monde: Monde = {
    tenants: [{ id: ORG, userId: 'hub-guilhem', metadata: {} }, { id: AUTRE, userId: 'hub-autre', metadata: {} }],
    membres: [{ userId: ROBERT, tenantId: ORG }],
    orgs: [{ tenantId: ORG, modules: ['notifuse'] }, { tenantId: AUTRE, modules: ['notifuse'] }],
  };

  it('organisation dont la personne est membre : le jeton la porte (veridian_org)', async () => {
    const r = await echangerPourApp(db(monde), { ...demande('notifuse'), veridian_org: ORG });
    const c = decodeJwt(r.access_token);
    expect([c.sub, c.veridian_org, c.veridian_sujet]).toEqual([ROBERT, ORG, 'personne']);
  });

  it('organisation dont elle n\'est pas membre : refusée, même si l\'app lui est ouverte ailleurs', async () => {
    await expect(echangerPourApp(db(monde), { ...demande('notifuse'), veridian_org: AUTRE })).rejects.toThrow(/organisation/);
  });

  it('identifiant illisible : refusé', async () => {
    await expect(echangerPourApp(db(monde), { ...demande('notifuse'), veridian_org: 'plomberie' })).rejects.toThrow(/veridian_org/);
  });

  // 16/12 (Builder) : « une personne membre d'une seule organisation devrait être servie sans --org ».
  it('sans organisation visée, UNE seule organisation ouvre l\'app : elle est signée d\'office', async () => {
    expect(decodeJwt((await echangerPourApp(db(monde), demande('notifuse'))).access_token).veridian_org).toBe(ORG);
  });

  it('sans organisation visée, DEUX organisations ouvrent l\'app : aucune n\'est choisie à sa place', async () => {
    const deux: Monde = { ...monde, membres: [{ userId: ROBERT, tenantId: ORG }, { userId: ROBERT, tenantId: AUTRE }] };
    expect(decodeJwt((await echangerPourApp(db(deux), demande('notifuse'))).access_token).veridian_org).toBeUndefined();
  });

  it('Builder coché dans l\'organisation : jeton builder, organisation signée', async () => {
    const b: Monde = { tenants: [{ id: ORG, userId: 'hub-guilhem', metadata: {} }], membres: [{ userId: ROBERT, tenantId: ORG }], orgs: [{ tenantId: ORG, modules: ['builder'] }] };
    const c = decodeJwt((await echangerPourApp(db(b), demande('builder'))).access_token);
    expect([c.aud, c.veridian_org]).toEqual(['builder', ORG]);
  });
});

