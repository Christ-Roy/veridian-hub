// « Mon IA » au coffre (VER-284), sans repli (12/12) : la clé part au Worker et nulle part ailleurs. L'empreinte et la fin restent en base.
// Un Worker absent ou refusant lève, jamais une écriture ou une lecture par colonne.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ErreurJeton } from '@/lib/coffre/jeton-coffre';
import { ErreurCoffre } from '@/lib/coffre/service';
import type { SecretsHub } from '@/lib/coffre/secrets';
import { brancher, cleEnClair, nomCleIa, revoquer } from '@/lib/ia/branchements';

import { secretsMemoire } from '../coffre/secrets-memoire';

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
  it('la clé part sous plateforme ; aucune colonne de clé ; empreinte et fin restent en base ; elle se relit', async () => {
    const v = await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, mem.secrets);
    expect(v.cleFin).toBe('mnop');
    expect(JSON.stringify(db.lignes)).not.toContain(CLE);
    expect(db.lignes[0]).not.toHaveProperty('cleScellee');
    expect(db.lignes[0]).toMatchObject({ cleFin: 'mnop' });
    expect(db.lignes[0].cleEmpreinte).toMatch(/^[0-9a-f]{64}$/);
    expect(mem.valeurs.get(`plateforme\u0000${nomCleIa('hub-robert', 'anthropic')}`)).toEqual({ genre: 'cle-ia', valeur: CLE });
    expect((await cleEnClair(db as never, 'hub-robert', mem.secrets))?.cle).toBe(CLE);
    expect(journal).not.toHaveBeenCalled();
  });

  it('le nom est une empreinte de (personne, fournisseur)', () => {
    expect(nomCleIa('hub-robert', 'anthropic')).toMatch(/^ia-[0-9a-f]{40}$/);
    expect(nomCleIa('hub-robert', 'anthropic')).not.toBe(nomCleIa('hub-robert', 'openai'));
    expect(nomCleIa('hub-robert', 'anthropic')).not.toBe(nomCleIa('autre', 'anthropic'));
  });

  it('reposer remplace la clé ; révoquer efface la ligne ET le secret du Worker', async () => {
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, mem.secrets);
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE.replace('ROBERT', 'NOUVEL') }, mem.secrets);
    expect((await cleEnClair(db as never, 'hub-robert', mem.secrets))?.cle).toContain('NOUVEL');
    expect(await revoquer(db as never, 'hub-robert', 'anthropic', mem.secrets)).toBe(true);
    expect(mem.valeurs.size).toBe(0);
    expect(await cleEnClair(db as never, 'hub-robert', mem.secrets)).toBeNull();
  });

  it('une ligne sans secret au Worker : aucune clé, jamais une lecture de colonne', async () => {
    db.lignes.push({ hubUserId: 'hub-robert', fournisseur: 'anthropic', moteur: 'cle-api', modele: 'm', cleEmpreinte: 'x', cleFin: 'mnop', updatedAt: new Date() });
    expect(await cleEnClair(db as never, 'hub-robert', mem.secrets)).toBeNull();
  });
});

describe('Worker absent ou refusant : rien n\'est écrit ni lu ailleurs', () => {
  it('la pose lève coffre_indisponible et n\'écrit aucune ligne', async () => {
    await expect(brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, absent)).rejects.toThrow('coffre_indisponible');
    expect(db.lignes).toHaveLength(0);
  });

  it('la lecture lève coffre_indisponible au lieu de répondre « pas de clé »', async () => {
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, mem.secrets);
    await expect(cleEnClair(db as never, 'hub-robert', absent)).rejects.toThrow('coffre_indisponible');
  });

  it('la révocation lève et garde la ligne : le client peut recommencer', async () => {
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, mem.secrets);
    await expect(revoquer(db as never, 'hub-robert', 'anthropic', absent)).rejects.toThrow('coffre_indisponible');
    expect(db.lignes).toHaveLength(1);
  });

  it('sans clé de signature du Hub (cle_absente) : même refus, rien d\'écrit', async () => {
    await expect(brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, sansJwk)).rejects.toThrow('cle_absente');
    expect(db.lignes).toHaveLength(0);
  });

  it('un refus du Worker remonte (écriture, lecture, révocation)', async () => {
    await brancher(db as never, 'hub-robert', { fournisseur: 'anthropic', cle: CLE }, mem.secrets);
    await expect(brancher(db as never, 'hub-robert', { fournisseur: 'openai', cle: CLE }, refuse)).rejects.toThrow('jeton_refuse');
    await expect(cleEnClair(db as never, 'hub-robert', refuse)).rejects.toThrow('jeton_refuse');
    await expect(revoquer(db as never, 'hub-robert', 'anthropic', refuse)).rejects.toThrow('jeton_refuse');
    expect(db.lignes).toHaveLength(1);
  });
});
