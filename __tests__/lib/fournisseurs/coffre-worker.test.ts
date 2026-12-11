// @vitest-environment node
// fournisseur_connexions portée au Worker coffre-clients (VER-284) : Worker présent, repli, Worker absent, refus qui remonte, course perdue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: vi.fn(async () => {}) }));

import { emplacementConnexion, jetonPour, jetonsDe, terminer, demarrer, type Db } from '@/lib/fournisseurs/connexion';
import { FOURNISSEURS, porteesDe } from '@/lib/fournisseurs/registre';
import { chiffrer, dechiffrer } from '@/lib/ia/coffre';
import { ErreurCoffre } from '@/lib/coffre/service';
import { nomVersion, VERSION_MIGREE } from '@/lib/coffre/versions';
import type { SecretsHub } from '@/lib/coffre/secrets';

import { secretsAbsent, secretsMemoire } from '../coffre/secrets-memoire';

const MS = FOURNISSEURS.microsoft;
const PM = porteesDe(MS, ['mail'])!;
const ENV = { INTEG_MICROSOFT_CLIENT_ID: 'app-client-id', INTEG_MICROSOFT_CLIENT_SECRET: 'secret-clair' } as NodeJS.ProcessEnv;
const BASE = new URL('https://hub.staging.veridian.site');
const TENANT = '11111111-1111-4111-8111-111111111111';
const RETOUR = 'https://crm.app.veridian.site/integrations';
const NOW = Date.parse('2026-12-05T10:00:00Z');
const b64 = (s: string) => Buffer.from(s).toString('base64url');
const idToken = (o: object) => `${b64('{"alg":"none"}')}.${b64(JSON.stringify(o))}.signature`;
const jetonOk = () =>
  new Response(JSON.stringify({ access_token: 'acces-neuf', expires_in: 3600, refresh_token: 'refresh-neuf', id_token: idToken({ oid: 'oid-1', iss: 'https://login.microsoftonline.com/tid-1/v2.0', aud: 'app-client-id', email: 'c@exemple.test' }) }), { status: 200 });

function fauxDb(perdreLaCourse = false) {
  const lignes: any[] = [];
  const cherche = (w: any) => lignes.find((l) => (w.where.tenantId_fournisseur ? l.tenantId === w.where.tenantId_fournisseur.tenantId && l.fournisseur === w.where.tenantId_fournisseur.fournisseur : l.id === w.where.id));
  return {
    lignes,
    tenant: { findUnique: vi.fn(async () => ({ userId: 'u-1', deletedAt: null })) },
    tenantApp: { findUnique: vi.fn(async () => ({ enabled: true })) },
    fournisseurConnexion: {
      findUnique: vi.fn(async (w: any) => { const x = cherche(w); return x ? { ...x } : null; }),
      upsert: vi.fn(async (w: any) => {
        const ex = cherche(w);
        if (ex) return Object.assign(ex, w.update);
        const neuve = { id: `id-${lignes.length + 1}`, ...w.create };
        lignes.push(neuve);
        return neuve;
      }),
      updateMany: vi.fn(async (w: any) => {
        if (perdreLaCourse) return { count: 0 };
        const cibles = lignes.filter((l) => l.id === w.where.id && (w.where.refreshChiffre === undefined || l.refreshChiffre === w.where.refreshChiffre));
        cibles.forEach((l) => Object.assign(l, w.data));
        return { count: cibles.length };
      }),
    },
    auditLog: { create: vi.fn(async () => ({})) },
  };
}

let journal: ReturnType<typeof vi.spyOn>;
let mem: ReturnType<typeof secretsMemoire>;
beforeEach(() => {
  vi.stubEnv('VAULT_ENC_KEY', 'k'.repeat(40));
  mem = secretsMemoire();
  journal = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => journal.mockRestore());

async function brancher(db: ReturnType<typeof fauxDb>, secrets: SecretsHub) {
  const u = new URL(demarrer({ f: MS, tenantId: TENANT, app: 'twenty', usages: ['mail'], retour: RETOUR, base: BASE }, { env: ENV, now: NOW }));
  const query = new URLSearchParams({ code: 'code-1', state: u.searchParams.get('state')! });
  return terminer({ f: MS, query, db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: (async () => jetonOk()) as never }, secrets);
}
const ligne = (extra: object) => ({ id: 'L1', tenantId: TENANT, fournisseur: 'microsoft', compteId: 'oid-1', compte: 'c@x.test', etat: 'active', scopes: PM.join(' '), expireLe: new Date(NOW - 1000), ...extra });
const renouveler = (db: ReturnType<typeof fauxDb>, secrets: SecretsHub) =>
  jetonPour({ f: MS, tenantId: TENANT, usage: 'mail', db: db as never }, { env: ENV, now: NOW, fetchImpl: (async () => jetonOk()) as never }, secrets);

describe('Worker présent', () => {
  it('le branchement range les jetons au Worker, sous l\'espace ; les colonnes ne portent qu\'une marque', async () => {
    const db = fauxDb();
    expect(await brancher(db, mem.secrets)).toEqual({ statut: 'connecte', retour: RETOUR });
    const l = db.lignes[0];
    expect(l.refreshChiffre).toMatch(/^coffre:/);
    expect(l.accesChiffre).toBe(l.refreshChiffre);
    expect(JSON.stringify(db.lignes)).not.toMatch(/refresh-neuf|acces-neuf/);
    const e = emplacementConnexion(TENANT, 'microsoft');
    expect(e.base).not.toContain(TENANT);
    const [cle, v] = [...mem.valeurs.entries()][0];
    expect(cle.startsWith(`${TENANT}\u0000fx-`)).toBe(true);
    expect(v.genre).toBe('jeton-fournisseur');
    expect(JSON.parse(v.valeur)).toEqual({ acces: 'acces-neuf', refresh: 'refresh-neuf' });
    expect(journal).not.toHaveBeenCalled();
  });

  it('un jeton d\'accès en cache est rendu depuis le Worker, sans renouveler', async () => {
    const db = fauxDb();
    await brancher(db, mem.secrets);
    db.lignes[0].expireLe = new Date(NOW + 30 * 60_000);
    const fetchImpl = vi.fn();
    const r = await jetonPour({ f: MS, tenantId: TENANT, usage: 'mail', db: db as never }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never }, mem.secrets);
    expect(r).toMatchObject({ statut: 'ok', access_token: 'acces-neuf' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('un renouvellement pose une version neuve, et l\'ancienne part du Worker', async () => {
    const db = fauxDb();
    await brancher(db, mem.secrets);
    const avant = db.lignes[0].refreshChiffre;
    db.lignes[0].expireLe = new Date(NOW - 1000);
    expect(await renouveler(db, mem.secrets)).toMatchObject({ statut: 'ok', access_token: 'acces-neuf' });
    expect(db.lignes[0].refreshChiffre).not.toBe(avant);
    expect(mem.valeurs.size).toBe(1);
    expect((await jetonsDe(mem.secrets, db.lignes[0]))?.refresh).toBe('refresh-neuf');
  });

  it('course perdue : la colonne ne bouge pas, et c\'est la version perdante qui part du Worker', async () => {
    const seed = fauxDb();
    await brancher(seed, mem.secrets);
    const db = fauxDb(true);
    db.lignes.push({ ...seed.lignes[0], expireLe: new Date(NOW - 1000) });
    const garde = db.lignes[0].refreshChiffre;
    await renouveler(db, mem.secrets);
    expect(db.lignes[0].refreshChiffre).toBe(garde);
    expect(mem.valeurs.size).toBe(1);
    expect((await jetonsDe(mem.secrets, db.lignes[0]))?.refresh).toBe('refresh-neuf');
  });
});

describe('repli de lecture pendant la bascule', () => {
  it('sans secret au Worker, les colonnes chiffrées servent, avec une ligne [coffre][legacy]', async () => {
    const l = ligne({ refreshChiffre: chiffrer('refresh-1'), accesChiffre: chiffrer('acces-1') });
    expect(await jetonsDe(mem.secrets, l)).toEqual({ acces: 'acces-1', refresh: 'refresh-1' });
    expect(journal).toHaveBeenCalledTimes(1);
    expect(String(journal.mock.calls[0][0])).toContain('[coffre][legacy]');
    expect(String(journal.mock.calls[0][0])).not.toContain('refresh-1');
  });

  it('le Worker est prioritaire sur les colonnes (version migrée) : pas de repli, pas de journal', async () => {
    await mem.secrets.ecrire(TENANT, nomVersion(emplacementConnexion(TENANT, 'microsoft'), VERSION_MIGREE), 'jeton-fournisseur', JSON.stringify({ acces: null, refresh: 'du-worker' }));
    const l = ligne({ refreshChiffre: chiffrer('refresh-1'), accesChiffre: null });
    expect((await jetonsDe(mem.secrets, l))?.refresh).toBe('du-worker');
    expect(journal).not.toHaveBeenCalled();
  });
});

describe('Worker pas encore déployé (COFFRE_WORKER_URL absente) : la prod ne change pas', () => {
  it('le branchement écrit les colonnes chiffrées comme avant, jamais en clair, puis se relit', async () => {
    const db = fauxDb();
    expect(await brancher(db, secretsAbsent)).toEqual({ statut: 'connecte', retour: RETOUR });
    const l = db.lignes[0];
    expect(JSON.stringify(db.lignes)).not.toMatch(/refresh-neuf|acces-neuf/);
    expect(dechiffrer(l.refreshChiffre)).toBe('refresh-neuf');
    expect(dechiffrer(l.accesChiffre)).toBe('acces-neuf');
    expect(String(journal.mock.calls.at(-1)?.[0])).toContain('[coffre][legacy]');
  });

  it('le jeton se renouvelle et se relit sur les colonnes', async () => {
    const db = fauxDb();
    db.lignes.push(ligne({ refreshChiffre: chiffrer('refresh-1'), accesChiffre: chiffrer('vieux') }));
    expect(await renouveler(db, secretsAbsent)).toMatchObject({ statut: 'ok', access_token: 'acces-neuf' });
    expect(dechiffrer(db.lignes[0].refreshChiffre)).toBe('refresh-neuf');
    db.lignes[0].expireLe = new Date(NOW + 30 * 60_000);
    expect(await jetonPour({ f: MS, tenantId: TENANT, usage: 'mail', db: db as never }, { env: ENV, now: NOW }, secretsAbsent)).toMatchObject({ statut: 'ok', access_token: 'acces-neuf' });
  });

  it('un refus du Worker (autre que l\'indisponibilité) remonte, en lecture comme en écriture', async () => {
    const refuse: SecretsHub = {
      lire: async () => {
        throw new ErreurCoffre('sujet_refuse', 403);
      },
      ecrire: async () => {
        throw new ErreurCoffre('sujet_refuse', 403);
      },
    };
    await expect(brancher(fauxDb(), refuse)).rejects.toThrow('sujet_refuse');
    await expect(jetonsDe(refuse, ligne({ refreshChiffre: chiffrer('r'), accesChiffre: null }))).rejects.toThrow('sujet_refuse');
  });
});
