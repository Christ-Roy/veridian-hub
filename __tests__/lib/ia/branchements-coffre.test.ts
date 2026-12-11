// @vitest-environment node
// « Mon IA » portée au coffre (VER-284) : la clé part au Worker, l'empreinte et la fin restent en base, et tant que le Worker
// n'est pas déployé (COFFRE_WORKER_URL absente) le comportement d'avant est inchangé.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ErreurJeton } from '@/lib/coffre/jeton-coffre';
import { ErreurCoffre } from '@/lib/coffre/service';
import type { SecretsHub } from '@/lib/coffre/secrets';
import { brancher, cleEnClair, nomCleIa, revoquer } from '@/lib/ia/branchements';
import { chiffrer } from '@/lib/ia/coffre';

import { secretsMemoire } from '../coffre/secrets-memoire';

const env = { VAULT_ENC_KEY: 'k'.repeat(43) } as NodeJS.ProcessEnv;
const CLE = 'sk-ant-api03-ROBERT-0123456789abcdefghijklmnop';

function base() {
  const lignes: any[] = [];
  const egal = (r: any, w: any) => Object.entries(w).every(([k, v]) => r[k] === v);
  return {
    lignes,
    iaBranchement: {
      upsert: async ({ where, create, update }: any) => {
        const r = lignes.find((x) => egal(x, where.hubUserId_fournisseur));
        if (r) return Object.assign(r, update, { updatedAt: new Date() });
        const n = { id: `b${lignes.length + 1}`, ...create, updatedAt: new Date() };
        lignes.push(n);
        return n;
      },
      findFirst: async ({ where }: any) => lignes.filter((x) => egal(x, where)).at(-1) ?? null,
      deleteMany: async ({ where }: any) => {
        const avant = lignes.length;
        for (let i = lignes.length - 1; i >= 0; i--) if (egal(lignes[i], where)) lignes.splice(i, 1);
        return { count: avant - lignes.length };
      },
    },
  };
}

const en = (e: () => Error): SecretsHub => ({
  lire: async () => { throw e(); },
  ecrire: async () => { throw e(); },
  supprimer: async () => { throw e(); },
});
const absent = en(() => new ErreurCoffre('coffre_indisponible', 503));
const refuse = en(() => new ErreurCoffre('jeton_refuse', 403));
const sansJwk = en(() => new ErreurJeton('cle_absente', 503));

let db: ReturnType<typeof base>;
let mem: ReturnType<typeof secretsMemoire>;
let journal: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  db = base();
  mem = secretsMemoire();
  journal = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => journal.mockRestore());

describe('Worker présent', () => {
  it('la clé part sous plateforme ; la colonne reste vide ; empreinte et fin restent en base ; elle se relit', async () => {
    const v = await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, env, mem.secrets);
    expect(v.cleFin).toBe('mnop');
    expect(JSON.stringify(db.lignes)).not.toContain(CLE);
    expect(db.lignes[0]).toMatchObject({ cleScellee: '', cleFin: 'mnop' });
    expect(db.lignes[0].cleEmpreinte).toMatch(/^[0-9a-f]{64}$/);
    expect(mem.valeurs.get(`plateforme\u0000${nomCleIa('hub-robert', 'anthropic')}`)).toEqual({ genre: 'cle-ia', valeur: CLE });
    expect((await cleEnClair(db as never, 'hub-robert', env, mem.secrets))?.cle).toBe(CLE);
    expect(journal).not.toHaveBeenCalled();
  });

  it('le nom est une empreinte de (personne, fournisseur)', () => {
    expect(nomCleIa('hub-robert', 'anthropic')).toMatch(/^ia-[0-9a-f]{40}$/);
    expect(nomCleIa('hub-robert', 'anthropic')).not.toBe(nomCleIa('hub-robert', 'openai'));
    expect(nomCleIa('hub-robert', 'anthropic')).not.toBe(nomCleIa('autre', 'anthropic'));
  });

  it('reposer remplace la clé ; révoquer efface la ligne ET le secret du Worker', async () => {
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, env, mem.secrets);
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE.replace('ROBERT', 'NOUVEL') }, env, mem.secrets);
    expect((await cleEnClair(db as never, 'hub-robert', env, mem.secrets))?.cle).toContain('NOUVEL');
    expect(await revoquer(db as never, 'hub-robert', 'anthropic', mem.secrets)).toBe(true);
    expect(mem.valeurs.size).toBe(0);
    expect(await cleEnClair(db as never, 'hub-robert', env, mem.secrets)).toBeNull();
  });
});

describe('repli de lecture pendant la bascule', () => {
  it('sans secret au Worker, la colonne chiffrée sert, avec une ligne [coffre][legacy] sans la clé', async () => {
    db.lignes.push({ hubUserId: 'hub-robert', fournisseur: 'anthropic', moteur: 'cle-api', modele: 'm', cleScellee: chiffrer(CLE, env), updatedAt: new Date() });
    expect((await cleEnClair(db as never, 'hub-robert', env, mem.secrets))?.cle).toBe(CLE);
    expect(String(journal.mock.calls[0][0])).toContain('[coffre][legacy]');
    expect(String(journal.mock.calls[0][0])).not.toContain(CLE);
  });

  it('le Worker est prioritaire sur la colonne', async () => {
    db.lignes.push({ hubUserId: 'hub-robert', fournisseur: 'anthropic', moteur: 'cle-api', modele: 'm', cleScellee: chiffrer('ancienne-cle-0123456789', env), updatedAt: new Date() });
    await mem.secrets.ecrire('plateforme', nomCleIa('hub-robert', 'anthropic'), 'cle-ia', CLE);
    expect((await cleEnClair(db as never, 'hub-robert', env, mem.secrets))?.cle).toBe(CLE);
    expect(journal).not.toHaveBeenCalled();
  });

  it('colonne vide et rien au Worker : aucune clé', async () => {
    db.lignes.push({ hubUserId: 'hub-robert', fournisseur: 'anthropic', moteur: 'cle-api', modele: 'm', cleScellee: '', updatedAt: new Date() });
    expect(await cleEnClair(db as never, 'hub-robert', env, mem.secrets)).toBeNull();
  });
});

describe('Worker absent (COFFRE_WORKER_URL pas posée) : la prod est inchangée', () => {
  it('la pose écrit la colonne chiffrée comme avant, jamais en clair, avec [coffre][legacy]', async () => {
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, env, absent);
    expect(JSON.stringify(db.lignes)).not.toContain(CLE);
    expect(db.lignes[0].cleScellee).not.toBe('');
    expect(String(journal.mock.calls.at(-1)?.[0])).toContain('[coffre][legacy]');
  });

  it('la lecture retombe sur la colonne et rend la clé', async () => {
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, env, absent);
    expect((await cleEnClair(db as never, 'hub-robert', env, absent))?.cle).toBe(CLE);
  });

  it('révoquer fonctionne : la ligne est effacée', async () => {
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, env, absent);
    expect(await revoquer(db as never, 'hub-robert', 'anthropic', absent)).toBe(true);
    expect(db.lignes).toHaveLength(0);
  });

  it('sans clé de signature du Hub (cle_absente), même repli', async () => {
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, env, sansJwk);
    expect((await cleEnClair(db as never, 'hub-robert', env, sansJwk))?.cle).toBe(CLE);
  });

  it('un refus du Worker n\'est pas masqué par le repli (écriture, lecture, révocation)', async () => {
    db.lignes.push({ hubUserId: 'hub-robert', fournisseur: 'anthropic', moteur: 'cle-api', modele: 'm', cleScellee: chiffrer(CLE, env), updatedAt: new Date() });
    await expect(brancher(db as never, 'hub-robert', { fournisseur: 'openai', cle: CLE }, env, refuse)).rejects.toThrow('jeton_refuse');
    await expect(cleEnClair(db as never, 'hub-robert', env, refuse)).rejects.toThrow('jeton_refuse');
    await expect(revoquer(db as never, 'hub-robert', 'anthropic', refuse)).rejects.toThrow('jeton_refuse');
    expect(db.lignes).toHaveLength(1);
  });
});
