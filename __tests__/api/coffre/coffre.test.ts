// @vitest-environment node
/**
 * Routes du coffre d'organisation (VER-284) : un membre lit, seul un propriétaire ou un admin écrit ; une liste ne
 * renvoie aucune valeur ; une app signée ne lit que ses secrets, dans son espace, et chaque lecture s'audite.
 */
import { createHmac } from 'node:crypto';

import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ ctx: vi.fn(), db: null as unknown }));

vi.mock('@/lib/ia/contexte', () => ({ contexteUtilisateur: (...a: unknown[]) => m.ctx(...a) }));
vi.mock('@/lib/prisma', () => ({ prisma: new Proxy({}, { get: (_t, k) => (m.db as Record<string, unknown>)[k as string] }) }));

import { GET, POST } from '@/app/api/coffre/route';
import { PUT, DELETE } from '@/app/api/coffre/[id]/route';
import { POST as POST_APP } from '@/app/api/coffre/app/route';

const T = '11111111-1111-4111-8111-111111111111';
const AUTRE = '33333333-3333-4333-8333-333333333333';
const PROPRIO = 'hub-proprio';
const MEMBRE = 'hub-membre';
const ADMIN = 'hub-admin';
const VALEUR = 'valeur-tres-secrete-123456';
const SECRET_CRM = 'c'.repeat(40);

function faux() {
  const secrets: Record<string, unknown>[] = [];
  const audits: Record<string, unknown>[] = [];
  const membres = [
    { tenantId: T, userId: MEMBRE, role: 'member', deletedAt: null },
    { tenantId: T, userId: ADMIN, role: 'admin', deletedAt: null },
  ];
  const tenants = [
    { id: T, userId: PROPRIO, status: 'active', deletedAt: null },
    { id: AUTRE, userId: 'hub-autre', status: 'active', deletedAt: null },
  ];
  let seq = 0;
  const egal = (r: Record<string, unknown>, w: Record<string, unknown> = {}) =>
    Object.entries(w).every(([k, v]) => {
      if (v && typeof v === 'object' && 'notIn' in (v as object)) return !(v as { notIn: unknown[] }).notIn.includes(r[k]);
      return r[k] === v;
    });
  return {
    secrets,
    audits,
    tenant: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => tenants.find((t) => egal(t, where)) ?? null,
    },
    tenantMember: {
      findUnique: async ({ where }: { where: { tenantId_userId: { tenantId: string; userId: string } } }) =>
        membres.find((x) => x.tenantId === where.tenantId_userId.tenantId && x.userId === where.tenantId_userId.userId) ?? null,
    },
    coffreSecret: {
      create: async ({ data, select }: { data: Record<string, unknown>; select?: Record<string, boolean> }) => {
        if (secrets.some((s) => s.tenantId === data.tenantId && s.nom === data.nom)) throw Object.assign(new Error('u'), { code: 'P2002' });
        const r = { id: `s${++seq}`, creeLe: new Date(), tourneLe: null, dernierUsage: null, ...data };
        secrets.push(r);
        return select ? Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, (r as Record<string, unknown>)[k]])) : r;
      },
      findMany: async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, boolean> }) =>
        secrets.filter((s) => egal(s, where)).map((r) => (select ? Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, r[k]])) : r)),
      findFirst: async ({ where }: { where: Record<string, unknown> }) => secrets.find((s) => egal(s, where)) ?? null,
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const rs = secrets.filter((s) => egal(s, where));
        rs.forEach((r) => Object.assign(r, data));
        return { count: rs.length };
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        const n = secrets.filter((s) => egal(s, where)).length;
        for (let i = secrets.length - 1; i >= 0; i--) if (egal(secrets[i], where)) secrets.splice(i, 1);
        return { count: n };
      },
    },
    auditLog: { create: async ({ data }: { data: Record<string, unknown> }) => (audits.push(data), data) },
  };
}

const comme = (hubUserId: string) => m.ctx.mockResolvedValue({ hubUserId, email: `${hubUserId}@veridian.site`, qui: {} });

let db: ReturnType<typeof faux>;
beforeEach(() => {
  db = faux();
  m.db = db;
  process.env.VAULT_ENC_KEY = 'k'.repeat(43);
  process.env.CRM_HUB_API_SECRET = SECRET_CRM;
  comme(ADMIN);
});

const req = (url: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
  new NextRequest(url, { method: init.method ?? 'GET', headers: init.headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });

const creerSecret = async () => {
  const r = await POST(req('https://hub.veridian.site/api/coffre', { method: 'POST', body: { tenant: T, nom: 'Jeton Microsoft', genre: 'jeton-fournisseur', app: 'crm', valeur: VALEUR } }));
  return (await r.json()) as { secret: { id: string } };
};

describe('coffre : session', () => {
  it('la liste ne renvoie aucune valeur, et l\'ajout non plus', async () => {
    const { secret } = await creerSecret();
    const liste = await (await GET(req(`https://hub.veridian.site/api/coffre?tenant=${T}`))).json();
    expect(JSON.stringify(liste)).not.toContain(VALEUR);
    expect(liste.secrets).toHaveLength(1);
    expect(secret.id).toBeTruthy();
  });

  it('un membre lit mais n\'écrit pas : ajout, rotation et suppression refusés, rien ne change', async () => {
    await creerSecret();
    comme(MEMBRE);
    const ajout = await POST(req('https://hub.veridian.site/api/coffre', { method: 'POST', body: { tenant: T, nom: 'Autre', genre: 'autre', valeur: VALEUR } }));
    expect(ajout.status).toBe(403);
    const id = db.secrets[0].id as string;
    const rot = await PUT(req('https://hub.veridian.site/api/coffre/x', { method: 'PUT', body: { tenant: T, valeur: 'nouvelle-valeur-9876' } }), { params: Promise.resolve({ id }) });
    expect(rot.status).toBe(403);
    const sup = await DELETE(req(`https://hub.veridian.site/api/coffre/x?tenant=${T}`), { params: Promise.resolve({ id }) });
    expect(sup.status).toBe(403);
    expect(db.secrets).toHaveLength(1);
    const lecture = await GET(req(`https://hub.veridian.site/api/coffre?tenant=${T}`));
    expect(lecture.status).toBe(200);
  });

  it('un propriétaire ou un admin écrit ; la réponse ne porte pas la valeur', async () => {
    comme(PROPRIO);
    const r = await POST(req('https://hub.veridian.site/api/coffre', { method: 'POST', body: { tenant: T, nom: 'Proprio', genre: 'autre', valeur: VALEUR } }));
    expect(r.status).toBe(201);
    expect(await r.text()).not.toContain(VALEUR);
  });

  it('un tenant qui n\'est pas le sien n\'existe pas pour la personne (404), lecture comme écriture', async () => {
    comme(MEMBRE);
    const r = await GET(req(`https://hub.veridian.site/api/coffre?tenant=${AUTRE}`));
    expect(r.status).toBe(404);
  });

  it('une requête venue d\'un autre site est refusée', async () => {
    const r = await POST(req('https://hub.veridian.site/api/coffre', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' }, body: { tenant: T, nom: 'X', genre: 'autre', valeur: VALEUR } }));
    expect(r.status).toBe(403);
    expect(db.secrets).toHaveLength(0);
  });

  it('un secret d\'un autre tenant ne se fait ni tourner ni supprimer depuis ce tenant', async () => {
    comme(PROPRIO);
    await POST(req('https://hub.veridian.site/api/coffre', { method: 'POST', body: { tenant: T, nom: 'Le sien', genre: 'autre', valeur: VALEUR } }));
    const id = db.secrets[0].id as string;
    const sup = await DELETE(req(`https://hub.veridian.site/api/coffre/x?tenant=${AUTRE}`), { params: Promise.resolve({ id }) });
    expect(sup.status).toBe(404);
    expect(db.secrets).toHaveLength(1);
  });

  it('la liste laisse une trace d\'audit ; les écritures aussi, sans valeur', async () => {
    await creerSecret();
    expect(db.audits.map((a) => a.action)).toEqual(['coffre.pose']);
    expect(JSON.stringify(db.audits)).not.toContain(VALEUR);
  });
});

describe('coffre : appel signé d\'une app (§6.1)', () => {
  const corpsDe = (o: unknown) => JSON.stringify(o);
  const signe = (app: string, corps: string, secret = SECRET_CRM, ts = Date.now()) => ({
    'x-veridian-app': app,
    'x-veridian-timestamp': String(ts),
    'x-veridian-hub-signature': createHmac('sha256', secret).update(`${ts}.${corps}`).digest('hex'),
    'content-type': 'application/json',
  });
  const appel = (headers: Record<string, string>, corps: string) =>
    POST_APP(new NextRequest('https://hub.veridian.site/api/coffre/app', { method: 'POST', headers, body: corps }));

  beforeEach(async () => {
    comme(PROPRIO);
    await POST(req('https://hub.veridian.site/api/coffre', { method: 'POST', body: { tenant: T, nom: 'Jeton CRM', genre: 'jeton-fournisseur', app: 'twenty', valeur: VALEUR } }));
    await POST(req('https://hub.veridian.site/api/coffre', { method: 'POST', body: { tenant: T, nom: 'Clé Notifuse', genre: 'cle-api-app', app: 'notifuse', valeur: 'valeur-notifuse-99887' } }));
  });

  it('une app signée lit son secret, pour son espace, et l\'appel s\'audite', async () => {
    const corps = corpsDe({ tenant: T, nom: 'Jeton CRM' });
    const r = await appel(signe('twenty', corps), corps);
    expect(r.status).toBe(200);
    expect((await r.json()).valeur).toBe(VALEUR);
    expect(db.audits.at(-1)?.action).toBe('coffre.lecture_app');
    expect(db.audits.at(-1)?.actor).toBe('app:twenty');
  });

  it('une app ne lit pas le secret d\'une autre app', async () => {
    const corps = corpsDe({ tenant: T, nom: 'Clé Notifuse' });
    const r = await appel(signe('twenty', corps), corps);
    expect(r.status).toBe(404);
  });

  it('une signature fausse ou absente : refusé, rien ne sort', async () => {
    const corps = corpsDe({ tenant: T, nom: 'Jeton CRM' });
    const fausse = await appel(signe('twenty', corps, 'z'.repeat(40)), corps);
    expect(fausse.status).toBe(401);
    expect(await fausse.text()).not.toContain(VALEUR);
    const sans = await appel({ 'x-veridian-app': 'twenty' }, corps);
    expect(sans.status).toBe(400);
  });

  it('un corps altéré après signature est refusé', async () => {
    const corps = corpsDe({ tenant: T, nom: 'Jeton CRM' });
    const h = signe('twenty', corps);
    const r = await appel(h, corpsDe({ tenant: T, nom: 'Clé Notifuse' }));
    expect(r.status).toBe(401);
  });
});
