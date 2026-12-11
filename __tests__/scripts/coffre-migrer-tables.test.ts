// @vitest-environment node
// Migrateurs de `fournisseur_connexions`, `connexions_externes` et `connecteur_clients` (VER-284) : le moteur écrit, relit, vide
// seulement si identique ; la colonne devient une marque que le code suit ; une ligne changée entre-temps n'est pas touchée.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ fournisseurs: [] as any[], externes: [] as any[], clients: [] as any[] }));
const tient = (x: any, w: any): boolean => Object.entries(w).every(([k, v]) => x[k] === v);
const majMany = (lignes: any[]) => async ({ where, data }: any) => {
  const c = lignes.filter((x) => tient(x, where));
  c.forEach((x) => Object.assign(x, data));
  return { count: c.length };
};
vi.mock('@/lib/prisma', () => ({
  prisma: {
    fournisseurConnexion: { findMany: async () => m.fournisseurs.map((x) => ({ ...x })), updateMany: (a: any) => majMany(m.fournisseurs)(a) },
    connexionExterne: { findMany: async () => m.externes.map((x) => ({ ...x })), updateMany: (a: any) => majMany(m.externes)(a) },
    connecteurClient: { findMany: async () => m.clients.map((x) => ({ ...x })), updateMany: (a: any) => majMany(m.clients)(a) },
  },
}));
vi.mock('@/lib/connecteurs/oauth', async () => ({ ...(await vi.importActual<object>('@/lib/connecteurs/oauth')), renouveler: vi.fn(), revoquer: vi.fn() }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: async () => {} }));
vi.mock('@/lib/mcp/cache', () => ({ oublierUtilisateur: () => {} }));

import { chiffrer } from '@/lib/ia/coffre';
import { emplacementJetons, emplacementAttente } from '@/lib/connecteurs/coffre';
import { emplacementClient, gestionClient, secretClient } from '@/lib/connecteurs/oauth';
import { emplacementConnexion, jetonsDe } from '@/lib/fournisseurs/connexion';
import { ouvrir } from '@/lib/coffre/versions';
import { secretsMemoire } from '../lib/coffre/secrets-memoire';
import { connecteurClients } from '../../scripts/coffre-migrer/connecteur_clients';
import { connexionExterne } from '../../scripts/coffre-migrer/connexion_externe';
import { fournisseurConnexions } from '../../scripts/coffre-migrer/fournisseur_connexions';
import { migrerTable } from '../../scripts/coffre-migrer/moteur';

const T = '11111111-1111-4111-8111-111111111111';
let mem: ReturnType<typeof secretsMemoire>;
beforeEach(() => {
  vi.stubEnv('VAULT_ENC_KEY', 'k'.repeat(40));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  m.fournisseurs = [];
  m.externes = [];
  m.clients = [];
  mem = secretsMemoire();
});

describe('fournisseur_connexions', () => {
  const ligne = () => ({ id: 'F1', tenantId: T, fournisseur: 'microsoft', refreshChiffre: chiffrer('refresh-1'), accesChiffre: chiffrer('acces-1') });

  it('dry-run : ne touche à rien ; migration : le Worker garde les jetons, les colonnes deviennent une marque que le code suit', async () => {
    m.fournisseurs = [ligne()];
    const sec = JSON.stringify(m.fournisseurs);
    expect(await migrerTable(fournisseurConnexions, mem.secrets, { dryRun: true })).toMatchObject({ lues: 1, ecrites: 0, videes: 0 });
    expect([mem.valeurs.size, JSON.stringify(m.fournisseurs)]).toEqual([0, sec]);
    const r = await migrerTable(fournisseurConnexions, mem.secrets, { dryRun: false });
    expect(r).toMatchObject({ lues: 1, ecrites: 1, verifiees: 1, videes: 1, echecs: [] });
    expect(m.fournisseurs[0].refreshChiffre).toBe('coffre:m0');
    expect(m.fournisseurs[0].accesChiffre).toBe('coffre:m0');
    expect(JSON.stringify(m.fournisseurs)).not.toMatch(/refresh-1|acces-1/);
    const [[cle, v]] = [...mem.valeurs.entries()];
    expect(cle.startsWith(`${T}\u0000fx-`)).toBe(true);
    expect(v.genre).toBe('jeton-fournisseur');
    expect(await jetonsDe(mem.secrets, m.fournisseurs[0])).toEqual({ acces: 'acces-1', refresh: 'refresh-1' });
    // Idempotent : plus rien à porter.
    expect(await migrerTable(fournisseurConnexions, mem.secrets, { dryRun: false })).toMatchObject({ lues: 0, ecrites: 0 });
  });

  it('une ligne sans refresh token (fournisseur sans offline) garde `refresh` vide ; une colonne illisible est comptée, rien n\'est écrit', async () => {
    m.fournisseurs = [{ ...ligne(), refreshChiffre: '' }, { ...ligne(), id: 'F2', fournisseur: 'google', refreshChiffre: 'v1.illisible.illisible.illisible', accesChiffre: null }];
    const r = await migrerTable(fournisseurConnexions, mem.secrets, { dryRun: false });
    expect(r).toMatchObject({ lues: 2, videes: 1 });
    expect(r.echecs).toEqual([{ id: 'F2', raison: 'dechiffrement' }]);
    expect(m.fournisseurs[0].refreshChiffre).toBe('');
    expect(m.fournisseurs[0].accesChiffre).toBe('coffre:m0');
    expect(m.fournisseurs[1].refreshChiffre).toBe('v1.illisible.illisible.illisible');
    expect(await jetonsDe(mem.secrets, m.fournisseurs[0])).toEqual({ acces: 'acces-1', refresh: '' });
  });

  it('un renouvellement passé entre la lecture et le vidage : la ligne n\'est pas touchée', async () => {
    m.fournisseurs = [ligne()];
    const l = (await fournisseurConnexions.lignes())[0];
    m.fournisseurs[0].refreshChiffre = 'coffre:abc';
    await fournisseurConnexions.vider(l);
    expect(m.fournisseurs[0].refreshChiffre).toBe('coffre:abc');
  });
});

describe('connexion_externe', () => {
  const ligne = () => ({ id: 'C1', hubUserId: 'h-1', connecteur: 'notion', accesChiffre: chiffrer('acces-1'), refreshChiffre: chiffrer('refresh-1'), attenteChiffre: chiffrer(JSON.stringify({ acces: 'acces-2', refresh: null, expireLe: null, compte: 'AUTRE' })) });

  it('les jetons et l\'attente vont au coffre `plateforme` (deux secrets) ; les colonnes deviennent des marques lisibles', async () => {
    m.externes = [ligne()];
    const r = await migrerTable(connexionExterne, mem.secrets, { dryRun: false });
    expect(r).toMatchObject({ lues: 2, ecrites: 2, verifiees: 2, videes: 2, echecs: [] });
    expect(m.externes[0]).toMatchObject({ accesChiffre: 'coffre:m0', refreshChiffre: 'coffre:m0', attenteChiffre: 'coffre:m0' });
    expect(JSON.stringify(m.externes)).not.toMatch(/acces-|refresh-/);
    expect([...mem.valeurs.keys()].every((k) => k.startsWith('plateforme\u0000cx-'))).toBe(true);
    expect([...mem.valeurs.keys()].join()).not.toMatch(/h-1|notion/);
    expect(await ouvrir(mem.secrets, emplacementJetons('h-1', 'notion'), m.externes[0].accesChiffre, () => null)).toEqual({ acces: 'acces-1', refresh: 'refresh-1' });
    expect(await ouvrir(mem.secrets, emplacementAttente('h-1', 'notion'), m.externes[0].attenteChiffre, () => null)).toEqual({ acces: 'acces-2', refresh: null, expireLe: null, compte: 'AUTRE' });
    expect(await migrerTable(connexionExterne, mem.secrets, { dryRun: false })).toMatchObject({ lues: 0 });
  });

  it('une connexion sans refresh ni attente : une seule partie ; la ligne rebranchée entre-temps n\'est pas touchée', async () => {
    m.externes = [{ ...ligne(), refreshChiffre: null, attenteChiffre: null }];
    const lignes = await connexionExterne.lignes();
    expect(lignes).toHaveLength(1);
    m.externes[0].accesChiffre = 'coffre:neuf';
    await connexionExterne.vider(lignes[0]);
    expect(m.externes[0].accesChiffre).toBe('coffre:neuf');
  });
});

describe('connecteur_clients', () => {
  const ligne = () => ({ connecteur: 'notion', retour: 'https://hub.test/r', secretChiffre: chiffrer('le-secret'), gestionChiffre: chiffrer(JSON.stringify({ jeton: 'jeton-gestion', adresse: 'https://notion.test/register/1' })) });

  it('le secret et la gestion vont au coffre `plateforme` ; le code les relit par la marque', async () => {
    m.clients = [ligne()];
    const r = await migrerTable(connecteurClients, mem.secrets, { dryRun: false });
    expect(r).toMatchObject({ lues: 2, ecrites: 2, verifiees: 2, videes: 2, echecs: [] });
    expect(m.clients[0]).toMatchObject({ secretChiffre: 'coffre:m0', gestionChiffre: 'coffre:m0' });
    expect(JSON.stringify(r)).not.toMatch(/le-secret|jeton-gestion|retour|notion\.test/);
    expect([...mem.valeurs.entries()].every(([k, v]) => k.startsWith('plateforme\u0000cc-') && v.genre === 'client-connecteur')).toBe(true);
    expect(await secretClient(m.clients[0], { secrets: mem.secrets })).toBe('le-secret');
    expect(await gestionClient(m.clients[0], { secrets: mem.secrets })).toEqual({ jeton: 'jeton-gestion', adresse: 'https://notion.test/register/1' });
    expect(emplacementClient('notion', 'https://hub.test/r', 'secret').base).not.toContain('notion');
  });

  it('un client sans secret (public) : seule la gestion est portée', async () => {
    m.clients = [{ ...ligne(), secretChiffre: null }];
    expect(await migrerTable(connecteurClients, mem.secrets, { dryRun: false })).toMatchObject({ lues: 1, videes: 1 });
    expect(m.clients[0].secretChiffre).toBeNull();
  });
});

describe('registre', () => {
  it('les trois tables sont inscrites', async () => {
    const { readFile } = await import('node:fs/promises');
    const src = await readFile('scripts/coffre-migrer.ts', 'utf8');
    for (const t of ['fournisseurConnexions', 'connexionExterne', 'connecteurClients']) expect(src).toContain(`migrerTable(${t}, s, o)`);
  });
});

void emplacementConnexion;
