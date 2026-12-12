// @vitest-environment node
// Routes du coffre clients (VER-284) : le Hub parle au VRAI Worker, en processus. Rôle, jeton d'app, alerte signée, audit.
import { createHmac, randomUUID } from 'node:crypto';

import { exportJWK } from 'jose';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ ctx: vi.fn(), db: null as unknown, emettre: vi.fn() }));

vi.mock('@/lib/ia/contexte', () => ({ contexteUtilisateur: (...a: unknown[]) => m.ctx(...a) }));
vi.mock('@/lib/prisma', () => ({ prisma: new Proxy({}, { get: (_t, k) => (m.db as Record<string, unknown>)[k as string] }) }));
vi.mock('@/lib/notifications/alerte', () => ({ emettreAlerte: (...a: unknown[]) => m.emettre(...a) }));

import { GET, POST } from '@/app/api/coffre/route';
import { PUT, DELETE } from '@/app/api/coffre/[id]/route';
import { POST as POST_APP } from '@/app/api/coffre/app/route';
import { POST as POST_ALERTE } from '@/app/api/coffre/alerte/route';
import { GET as GET_AUDIT } from '@/app/api/coffre/audit/route';
import { signerCorps } from '@/workers/coffre-clients/src/alerte';
import { gerer } from '@/workers/coffre-clients/src/gerer';

import { ALERTE_SECRET, ISS, monde, nouvelleCle, ORG, type Cle, type Monde } from '../../coffre-clients/harnais';

const T = ORG;
const PROPRIO = 'hub-proprio';
const MEMBRE = 'hub-membre';
const VALEUR = 'valeur-tres-secrete-123456';
const SECRET_CRM = 'c'.repeat(40);
const URL_WORKER = 'https://coffre.test';

let cle: Cle;
let w: Monde;
let roles: Record<string, string>;

function fauxPrisma() {
  const membres = [{ tenantId: T, userId: MEMBRE, role: 'member', deletedAt: null }];
  const tenants = [{ id: T, userId: PROPRIO, status: 'active', deletedAt: null }];
  const egal = (r: Record<string, unknown>, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (v && typeof v === 'object' && 'notIn' in (v as object)) return !(v as { notIn: unknown[] }).notIn.includes(r[k]);
      return r[k] === v;
    });
  return {
    tenant: { findFirst: async ({ where }: { where: Record<string, unknown> }) => tenants.find((t) => egal(t, where)) ?? null },
    tenantMember: {
      findUnique: async ({ where }: { where: { tenantId_userId: { tenantId: string; userId: string } } }) =>
        membres.find((x) => x.tenantId === where.tenantId_userId.tenantId && x.userId === where.tenantId_userId.userId) ?? null,
    },
  };
}

beforeAll(async () => {
  cle = await nouvelleCle();
  process.env.MCP_SIGNING_JWK = JSON.stringify({ ...(await exportJWK(cle.privee)), kid: cle.kid, alg: 'ES256', use: 'sig' });
  process.env.AUTH_URL = ISS;
  process.env.COFFRE_WORKER_URL = URL_WORKER;
  process.env.COFFRE_ALERTE_SECRET = ALERTE_SECRET;
  process.env.CRM_HUB_API_SECRET = SECRET_CRM;
  process.env.FLUX_COOKIE_KEY = 'k'.repeat(43);
});
afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.clearAllMocks();
  w = monde(cle);
  m.db = fauxPrisma();
  roles = { [PROPRIO]: 'owner', [MEMBRE]: 'member' };
  // Le Hub appelle le Worker : ici, le Worker en processus. Le Worker relit le JWKS du Hub via la même table en mémoire.
  vi.stubGlobal('fetch', (u: string, i?: RequestInit) => gerer(new Request(u, i), w.env, w.deps));
  m.ctx.mockImplementation(async () => ({ hubUserId: currentUser, email: `${currentUser}@veridian.site` }));
});

let currentUser = PROPRIO;
const comme = (u: string) => {
  currentUser = u;
};
void roles;

const req = (url: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
  new NextRequest(url, { method: init.method ?? 'GET', headers: init.headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });

async function poserComme(u: string, nom = 'Jeton CRM', app = 'twenty', valeur = VALEUR) {
  comme(u);
  return POST(req('https://hub.veridian.site/api/coffre', { method: 'POST', body: { tenant: T, nom, genre: 'jeton-fournisseur', app, valeur } }));
}

describe('coffre clients : écran et API du Hub', () => {
  it('liste sans valeur ; la pose répond sans la valeur ; le Worker chiffre', async () => {
    comme(PROPRIO);
    const r = await poserComme(PROPRIO);
    expect(r.status).toBe(201);
    const texte = await r.text();
    expect(texte).not.toContain(VALEUR);
    const liste = await GET(req(`https://hub.veridian.site/api/coffre?tenant=${T}`));
    const corps = await liste.text();
    expect(liste.status).toBe(200);
    expect(corps).not.toContain(VALEUR);
    expect(JSON.parse(corps).secrets).toHaveLength(1);
    const ligne = w.sql.prepare('SELECT scelle FROM secrets').get() as { scelle: string };
    expect(ligne.scelle).not.toContain(VALEUR);
  });

  it('un membre lit mais n\'écrit pas (403) ; rien n\'est changé', async () => {
    await poserComme(PROPRIO);
    comme(MEMBRE);
    const ajout = await POST(req('https://hub.veridian.site/api/coffre', { method: 'POST', body: { tenant: T, nom: 'Autre', genre: 'autre', valeur: VALEUR } }));
    expect(ajout.status).toBe(403);
    expect((await ajout.json()).error).toBe('role_insuffisant');
    const id = (w.sql.prepare('SELECT id FROM secrets').get() as { id: string }).id;
    const rot = await PUT(req('https://hub.veridian.site/api/coffre/x', { method: 'PUT', body: { tenant: T, valeur: 'nouvelle-valeur-9876' } }), { params: Promise.resolve({ id }) });
    expect(rot.status).toBe(403);
    const sup = await DELETE(req(`https://hub.veridian.site/api/coffre/x?tenant=${T}`), { params: Promise.resolve({ id }) });
    expect(sup.status).toBe(403);
    expect((w.sql.prepare('SELECT COUNT(*) AS n FROM secrets').get() as { n: number }).n).toBe(1);
    expect((await GET(req(`https://hub.veridian.site/api/coffre?tenant=${T}`))).status).toBe(200);
  });

  it('un tenant qui n\'est pas le sien n\'existe pas pour la personne (404)', async () => {
    comme(MEMBRE);
    expect((await GET(req('https://hub.veridian.site/api/coffre?tenant=33333333-3333-4333-8333-333333333333'))).status).toBe(404);
  });

  it('une requête venue d\'un autre site est refusée', async () => {
    comme(PROPRIO);
    const r = await POST(req('https://hub.veridian.site/api/coffre', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' }, body: { tenant: T, nom: 'X', genre: 'autre', valeur: VALEUR } }));
    expect(r.status).toBe(403);
    expect((w.sql.prepare('SELECT COUNT(*) AS n FROM secrets').get() as { n: number }).n).toBe(0);
  });

  it('le journal est réservé au propriétaire ou à l\'admin et ne porte aucune valeur', async () => {
    await poserComme(PROPRIO);
    comme(PROPRIO);
    const ok = await GET_AUDIT(req(`https://hub.veridian.site/api/coffre/audit?tenant=${T}`));
    expect(ok.status).toBe(200);
    const texte = await ok.text();
    expect(texte).toContain('coffre.pose');
    expect(texte).not.toContain(VALEUR);
    comme(MEMBRE);
    expect((await GET_AUDIT(req(`https://hub.veridian.site/api/coffre/audit?tenant=${T}`))).status).toBe(403);
  });
});

describe('coffre clients : app signée (§6.1)', () => {
  const corpsDe = (o: unknown) => JSON.stringify(o);
  const signe = (app: string, corps: string, secret = SECRET_CRM, ts = Date.now()) => ({
    'x-veridian-app': app,
    'x-veridian-timestamp': String(ts),
    'x-veridian-hub-signature': createHmac('sha256', secret).update(`${ts}.${corps}`).digest('hex'),
    'content-type': 'application/json',
  });
  const appel = (headers: Record<string, string>, corps: string) => POST_APP(new NextRequest('https://hub.veridian.site/api/coffre/app', { method: 'POST', headers, body: corps }));

  it('une app signée reçoit un jeton de lecture pour ses seuls secrets ; la valeur se lit au Worker', async () => {
    await poserComme(PROPRIO, 'Jeton CRM', 'twenty');
    await poserComme(PROPRIO, 'Clé Notifuse', 'notifuse', 'valeur-notifuse-99887');
    const corps = corpsDe({ tenant: T });
    const r = await appel(signe('twenty', corps), corps);
    expect(r.status).toBe(200);
    const j = (await r.json()) as { jeton: string; lecture: string };
    expect(j.lecture).toBe(`${URL_WORKER}/secrets/valeur`);
    const lu = await gerer(new Request(`${URL_WORKER}/secrets/valeur?nom=Jeton%20CRM`, { headers: { authorization: `Bearer ${j.jeton}` } }), w.env, w.deps);
    expect((await lu.json()).valeur).toBe(VALEUR);
    const autre = await gerer(new Request(`${URL_WORKER}/secrets/valeur?nom=Cl%C3%A9%20Notifuse`, { headers: { authorization: `Bearer ${j.jeton}` } }), w.env, w.deps);
    expect(autre.status).toBe(403);
  });

  it('une signature fausse ou absente : aucun jeton', async () => {
    const corps = corpsDe({ tenant: T });
    expect((await appel(signe('twenty', corps, 'z'.repeat(40)), corps)).status).toBe(401);
    expect((await appel({ 'x-veridian-app': 'twenty' }, corps)).status).toBe(400);
  });
});

describe('coffre clients : alerte reçue du Worker', () => {
  const corps = JSON.stringify({ evenement: 'coffre.lecture_anormale', org: T, heure: '2026-12-11T20', lectures: 501, seuil: 500 });
  const envoi = (sig: string, ts: number, texte = corps) =>
    POST_ALERTE(new NextRequest('https://app.veridian.site/api/coffre/alerte', { method: 'POST', headers: { 'x-coffre-horodatage': String(ts), 'x-coffre-signature': sig }, body: texte }));

  it('une alerte signée par le Worker est acceptée et émise en flux alerte', async () => {
    const ts = Date.now();
    const sig = await signerCorps(ALERTE_SECRET, ts, corps);
    const r = await envoi(sig, ts);
    expect(r.status).toBe(202);
    expect(m.emettre).toHaveBeenCalledTimes(1);
    expect(m.emettre.mock.calls[0][0]).toMatchObject({ evenement: 'coffre.lecture_anormale', impact: 'client' });
  });

  it('une alerte mal signée n\'émet rien ; sans secret posé, 503', async () => {
    const ts = Date.now();
    expect((await envoi('00'.repeat(32), ts)).status).toBe(401);
    expect(m.emettre).not.toHaveBeenCalled();
    const sans = process.env.COFFRE_ALERTE_SECRET;
    process.env.COFFRE_ALERTE_SECRET = '';
    expect((await envoi(await signerCorps(ALERTE_SECRET, ts, corps), ts)).status).toBe(503);
    process.env.COFFRE_ALERTE_SECRET = sans;
  });
});

void randomUUID;
