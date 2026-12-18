// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: vi.fn(async () => undefined) }));

import { writeAuditLog } from '@/lib/admin/audit-log';
import { Liens, outilsVisibles, reglerLiens } from '@/lib/organisations/liens';

const ASD = '11111111-1111-4111-8111-111111111111';
const AUTRE = '22222222-2222-4222-8222-222222222222';
const SUPPRIME = '33333333-3333-4333-8333-333333333333';
const PROPRIO = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ADMIN = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SALARIE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ETRANGER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

type Ligne = { id: string; tenantId: string; nom: string; url: string; description: string | null; icone: string; acces: string; imageUrl: string | null; ordre: number; poseLe: Date; posePar: string };

function base() {
  const tenants = [
    { id: ASD, userId: PROPRIO, name: 'Compte ASD', deletedAt: null as Date | null },
    { id: AUTRE, userId: ETRANGER, name: 'Autre', deletedAt: null as Date | null },
    { id: SUPPRIME, userId: ETRANGER, name: 'Supprimé', deletedAt: new Date() as Date | null },
  ];
  const membres = [
    { tenantId: ASD, userId: ADMIN, role: 'admin', deletedAt: null },
    { tenantId: ASD, userId: SALARIE, role: 'member', deletedAt: null },
    { tenantId: SUPPRIME, userId: SALARIE, role: 'member', deletedAt: null },
  ];
  let liens: Ligne[] = [];
  let n = 0;
  const dedans = (v: string, w: { in?: string[] } | string | undefined) => (w === undefined ? true : typeof w === 'string' ? v === w : (w.in ?? []).includes(v));
  const db = {
    tenant: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => tenants.find((t) => t.id === where.id && !t.deletedAt) ?? null),
      findMany: vi.fn(async ({ where }: { where: { userId?: string; id?: { in: string[] } } }) =>
        tenants.filter((t) => !t.deletedAt && (where.userId === undefined || t.userId === where.userId) && dedans(t.id, where.id)),
      ),
    },
    tenantMember: { findMany: vi.fn(async ({ where }: { where: { userId: string } }) => membres.filter((m) => m.userId === where.userId && !m.deletedAt)) },
    organisation: { findMany: vi.fn(async () => [{ tenantId: ASD, nomAffiche: 'Animal Services Distribution' }]) },
    organisationLien: {
      findMany: vi.fn(async ({ where }: { where: { tenantId: string | { in: string[] } } }) =>
        liens.filter((l) => dedans(l.tenantId, where.tenantId as never)).sort((a, b) => a.ordre - b.ordre),
      ),
      deleteMany: vi.fn(({ where }: { where: { tenantId: string } }) => ({ op: 'del', tenantId: where.tenantId })),
      create: vi.fn(({ data }: { data: Omit<Ligne, 'id' | 'poseLe'> }) => ({ op: 'add', data })),
    },
    $transaction: vi.fn(async (ops: { op: string; tenantId?: string; data?: Omit<Ligne, 'id' | 'poseLe'> }[]) => {
      for (const o of ops) {
        if (o.op === 'del') liens = liens.filter((l) => l.tenantId !== o.tenantId);
        else liens.push({ ...o.data!, id: `l${++n}`, poseLe: new Date() });
      }
    }),
    auditLog: {},
  };
  return db;
}

const LISTE = Liens.parse([
  { nom: 'ERP', url: 'https://erp.exemple.fr/', icone: 'erp' },
  { nom: 'Stripe', url: 'https://dashboard.stripe.com/', icone: 'stripe', acces: 'admins' },
  { nom: 'Webmail', url: 'https://mail.infomaniak.com/', icone: 'mail', description: 'Votre boîte' },
]);

describe('Lien : une adresse sûre, rien d\'autre', () => {
  it('https seul ; ni http, ni javascript:, ni identifiants dans l\'adresse, ni caractère de contrôle ; 20 au plus', () => {
    const un = (url: string, nom = 'X') => Liens.safeParse([{ nom, url }]).success;
    expect(un('https://erp.exemple.fr/')).toBe(true);
    expect(un('http://erp.exemple.fr/')).toBe(false);
    expect(un('javascript:alert(1)')).toBe(false);
    expect(un('https://moi:secret@erp.exemple.fr/')).toBe(false);
    expect(un('https://localhost/')).toBe(false);
    expect(un('https://erp.exemple.fr/', 'a\u0007b')).toBe(false);
    expect(Liens.safeParse(Array.from({ length: 21 }, () => ({ nom: 'X', url: 'https://a.fr/' }))).success).toBe(false);
    expect(Liens.parse([{ nom: 'X', url: 'https://a.fr/' }])[0]).toMatchObject({ icone: 'autre', acces: 'tous' });
  });
});

// Aucun appel réseau en test : l'icône du site est fournie par ce double.
const icone = vi.fn(async (url: string) => `https://${new URL(url).hostname}/icon.png`);

describe('reglerLiens', () => {
  let db: ReturnType<typeof base>;
  beforeEach(() => {
    db = base();
    vi.clearAllMocks();
  });
  it('remplace la liste dans l\'ordre donné, relue, tracée ; un tenant absent ou supprimé est refusé', async () => {
    const r = await reglerLiens(db as never, { tenantId: ASD, liens: LISTE, acteur: 'token:ADMIN_SECRET' }, icone);
    expect('liens' in r && r.liens.map((l) => l.nom)).toEqual(['ERP', 'Stripe', 'Webmail']);
    expect(writeAuditLog).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'organisation.liens_regles', targetId: ASD }));
    const r2 = await reglerLiens(db as never, { tenantId: ASD, liens: LISTE.slice(0, 1), acteur: 'x' }, icone);
    expect('liens' in r2 && r2.liens.map((l) => l.nom)).toEqual(['ERP']);
    expect(await reglerLiens(db as never, { tenantId: SUPPRIME, liens: LISTE, acteur: 'x' }, icone)).toEqual({ refus: 'tenant_introuvable' });
  });
  it('l\'icône du site est lue pour un outil sans marque reconnue, jamais pour Stripe ou Infomaniak ; un échec laisse null', async () => {
    const r = await reglerLiens(db as never, { tenantId: ASD, liens: LISTE, acteur: 'x' }, icone);
    expect(icone.mock.calls.map(([u]) => u)).toEqual(['https://erp.exemple.fr/']);
    expect('liens' in r && r.liens.map((l) => l.imageUrl)).toEqual(['https://erp.exemple.fr/icon.png', null, null]);
    const r2 = await reglerLiens(db as never, { tenantId: ASD, liens: LISTE, acteur: 'x' }, async () => { throw new Error('injoignable'); });
    expect('liens' in r2 && r2.liens[0].imageUrl).toBeNull();
  });
});

describe('outilsVisibles', () => {
  let db: ReturnType<typeof base>;
  beforeEach(async () => {
    db = base();
    await reglerLiens(db as never, { tenantId: ASD, liens: LISTE, acteur: 'x' }, icone);
  });
  it('propriétaire et administrateur voient tout ; un salarié ne voit pas les outils réservés aux admins', async () => {
    const noms = async (u: string) => (await outilsVisibles(db as never, u)).flatMap((o) => o.liens.map((l) => l.nom));
    expect(await noms(PROPRIO)).toEqual(['ERP', 'Stripe', 'Webmail']);
    expect(await noms(ADMIN)).toEqual(['ERP', 'Stripe', 'Webmail']);
    expect(await noms(SALARIE)).toEqual(['ERP', 'Webmail']);
  });
  it('rien pour qui n\'est pas de l\'organisation ; le nom affiché de l\'organisation fait le titre', async () => {
    expect(await outilsVisibles(db as never, ETRANGER)).toEqual([]);
    expect((await outilsVisibles(db as never, SALARIE))[0].nom).toBe('Animal Services Distribution');
  });
});
