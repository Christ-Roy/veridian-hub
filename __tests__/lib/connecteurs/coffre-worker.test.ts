// @vitest-environment node
// connexion_externe portée au Worker coffre-clients (VER-284) : Worker présent, repli, Worker absent, refus qui remonte, course perdue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ renouveler: vi.fn(), revoquer: vi.fn() }));
vi.mock('@/lib/connecteurs/oauth', () => ({ renouveler: (...a: unknown[]) => m.renouveler(...a), revoquer: (...a: unknown[]) => m.revoquer(...a) }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: async () => {} }));
vi.mock('@/lib/mcp/cache', () => ({ oublierUtilisateur: () => {} }));

import { couper, emplacementJetons, garder, jetonDe, trancher } from '@/lib/connecteurs/coffre';
import { connecteur } from '@/lib/connecteurs/registre';
import { chiffrer, dechiffrer } from '@/lib/ia/coffre';
import { ErreurCoffre } from '@/lib/coffre/service';
import type { SecretsHub } from '@/lib/coffre/secrets';

import { secretsAbsent, secretsMemoire } from '../coffre/secrets-memoire';
import { fausseBaseConnexions } from './fausse-base';

const N = connecteur('notion')!;
const NOW = Date.parse('2026-11-25T10:00:00Z');
const R = 'https://hub.test/r';
const J = (o: object = {}) => ({ acces: 'acces-1', refresh: 'refresh-1', expireLe: new Date(NOW + 3_600_000), compte: null, ...o });
const base = fausseBaseConnexions();
const db = base as never;
const l = () => base.connexionExterne.lignes;
const revoques = () => m.revoquer.mock.calls.flatMap((c) => c[2] as string[]);
let mem: ReturnType<typeof secretsMemoire>;
let journal: ReturnType<typeof vi.spyOn>;
const poser = (secrets: SecretsHub, j: object = {}) => garder(db, 'h', 'notion', J(j), R, { now: NOW, secrets });
const jeton = (secrets: SecretsHub, o: object = {}) => jetonDe(db, 'h', N, R, { now: NOW, secrets, ...o });

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('VAULT_ENC_KEY', 'k'.repeat(40));
  vi.spyOn(console, 'error').mockReturnValue();
  journal = vi.spyOn(console, 'warn').mockImplementation(() => {});
  base.connexionExterne.vider();
  base.user.vider();
  m.revoquer.mockResolvedValue(true);
  mem = secretsMemoire();
});
afterEach(() => vi.restoreAllMocks());

describe('Worker présent', () => {
  it('garder : les jetons vont au coffre `plateforme` sous un nom d\'empreinte ; la base ne porte qu\'une marque', async () => {
    expect(await poser(mem.secrets)).toBe('branchee');
    expect(l()[0].accesChiffre).toMatch(/^coffre:/);
    expect(l()[0].refreshChiffre).toBe(l()[0].accesChiffre);
    expect(/acces-|refresh-/.test(JSON.stringify(l()))).toBe(false);
    const [[cle, v]] = [...mem.valeurs.entries()];
    expect(cle.startsWith('plateforme\u0000cx-')).toBe(true);
    expect(cle).not.toMatch(/notion|\bh\b/);
    expect(v.genre).toBe('jeton-fournisseur');
    expect(JSON.parse(v.valeur)).toEqual({ acces: 'acces-1', refresh: 'refresh-1' });
    expect(journal).not.toHaveBeenCalled();
  });

  it('jetonDe : le jeton valable se lit au Worker ; échu, il se renouvelle en version neuve et l\'ancienne part', async () => {
    await poser(mem.secrets);
    expect(await jeton(mem.secrets)).toBe('acces-1');
    const avant = l()[0].accesChiffre;
    m.renouveler.mockResolvedValue(J({ acces: 'acces-2', refresh: 'refresh-2' }));
    expect(await jeton(mem.secrets, { force: true })).toBe('acces-2');
    expect(m.renouveler.mock.calls[0][2]).toBe('refresh-1');
    expect(l()[0].accesChiffre).not.toBe(avant);
    expect(mem.valeurs.size).toBe(1);
    expect(await jeton(mem.secrets)).toBe('acces-2');
  });

  it('renouvellement perdu dans une course : la colonne ne bouge pas, c\'est la version perdante qui part du Worker', async () => {
    await poser(mem.secrets);
    const garde = l()[0].accesChiffre;
    m.renouveler.mockResolvedValue(J({ acces: 'acces-2', refresh: 'refresh-2' }));
    const reel = base.connexionExterne.updateMany;
    vi.spyOn(base.connexionExterne, 'updateMany').mockImplementation(async (a: any) => (a.data.etat === 'active' && 'renouveleLe' in a.data ? { count: 0 } : reel(a)));
    await jeton(mem.secrets, { force: true });
    expect(l()[0].accesChiffre).toBe(garde);
    expect(mem.valeurs.size).toBe(1);
    expect(await jeton(mem.secrets)).toBe('acces-1');
  });

  it('rebranchement : le neuf attend au Worker ; remplacer le prend et retire l\'ancien et l\'attente', async () => {
    await poser(mem.secrets);
    expect(await poser(mem.secrets, { acces: 'acces-2', refresh: 'refresh-2' })).toBe('a_confirmer');
    expect(l()[0].attenteChiffre).toMatch(/^coffre:/);
    expect(mem.valeurs.size).toBe(2);
    expect(/acces-2|refresh-2/.test(JSON.stringify(l()))).toBe(false);
    expect(await jeton(mem.secrets)).toBe('acces-1');
    expect((await trancher(db, 'h', 'notion', 'remplacer', R, { now: NOW, secrets: mem.secrets })).fait).toBe(true);
    expect(revoques()).toEqual(['refresh-1', 'acces-1']);
    expect(l()[0].attenteChiffre).toBeNull();
    expect(mem.valeurs.size).toBe(1);
    expect(await jeton(mem.secrets)).toBe('acces-2');
  });

  it('couper : les jetons lus au Worker sont révoqués, puis rien ne reste au Worker', async () => {
    await poser(mem.secrets);
    await poser(mem.secrets, { acces: 'acces-2', refresh: 'refresh-2' });
    expect(await couper(db, 'h', 'notion', R, { now: NOW, secrets: mem.secrets })).toEqual({ coupee: true, revoquee: true });
    expect(revoques()).toEqual(['refresh-1', 'acces-1', 'refresh-2', 'acces-2']);
    expect(l()).toHaveLength(0);
    expect(mem.valeurs.size).toBe(0);
  });
});

describe('repli de lecture pendant la bascule', () => {
  it('une colonne chiffrée d\'avant sert quand le Worker n\'a rien, avec [coffre][legacy]', async () => {
    await base.connexionExterne.create({ data: { hubUserId: 'h', connecteur: 'notion', accesChiffre: chiffrer('acces-1'), refreshChiffre: chiffrer('refresh-1'), expireLe: new Date(NOW + 3_600_000), etat: 'active' } });
    expect(await jeton(mem.secrets)).toBe('acces-1');
    expect(String(journal.mock.calls[0][0])).toContain('[coffre][legacy]');
    expect(String(journal.mock.calls[0][0])).not.toContain('acces-1');
  });

  it('le Worker est prioritaire sur la colonne chiffrée (version migrée)', async () => {
    await base.connexionExterne.create({ data: { hubUserId: 'h', connecteur: 'notion', accesChiffre: chiffrer('ancien'), refreshChiffre: null, expireLe: new Date(NOW + 3_600_000), etat: 'active' } });
    const e = emplacementJetons('h', 'notion');
    await mem.secrets.ecrire(e.organisation, `${e.base}-m0`, e.genre, JSON.stringify({ acces: 'du-worker', refresh: null }));
    expect(await jeton(mem.secrets)).toBe('du-worker');
    expect(journal).not.toHaveBeenCalled();
  });
});

describe('Worker pas encore déployé (COFFRE_WORKER_URL absente) : la prod ne change pas', () => {
  it('garder écrit les colonnes chiffrées comme avant, jamais en clair ; le jeton se relit et se renouvelle', async () => {
    expect(await poser(secretsAbsent)).toBe('branchee');
    expect(/acces-|refresh-/.test(JSON.stringify(l()))).toBe(false);
    expect(dechiffrer(l()[0].accesChiffre)).toBe('acces-1');
    expect(dechiffrer(l()[0].refreshChiffre)).toBe('refresh-1');
    expect(String(journal.mock.calls.at(-1)?.[0])).toContain('[coffre][legacy]');
    expect(await jeton(secretsAbsent)).toBe('acces-1');
    m.renouveler.mockResolvedValue(J({ acces: 'acces-2', refresh: 'refresh-2' }));
    expect(await jeton(secretsAbsent, { force: true })).toBe('acces-2');
    expect(dechiffrer(l()[0].refreshChiffre)).toBe('refresh-2');
  });

  it('le rebranchement, sa décision et la coupure marchent sur les colonnes', async () => {
    await poser(secretsAbsent);
    expect(await poser(secretsAbsent, { acces: 'acces-2', refresh: 'refresh-2' })).toBe('a_confirmer');
    expect(dechiffrer(l()[0].attenteChiffre)).toContain('acces-2');
    await trancher(db, 'h', 'notion', 'remplacer', R, { now: NOW, secrets: secretsAbsent });
    expect(await jeton(secretsAbsent)).toBe('acces-2');
    expect(await couper(db, 'h', 'notion', R, { now: NOW, secrets: secretsAbsent })).toEqual({ coupee: true, revoquee: true });
    expect(revoques()).toEqual(['refresh-1', 'acces-1', 'refresh-2', 'acces-2']);
  });

  it('un refus du Worker (autre que l\'indisponibilité) remonte, et le jeton neuf n\'est pas gardé', async () => {
    const refuse: SecretsHub = {
      lire: async () => {
        throw new ErreurCoffre('sujet_refuse', 403);
      },
      ecrire: async () => {
        throw new ErreurCoffre('sujet_refuse', 403);
      },
    };
    await expect(poser(refuse)).rejects.toThrow('sujet_refuse');
    expect(l()).toHaveLength(0);
    expect(revoques()).toEqual(['refresh-1', 'acces-1']);
  });
});
