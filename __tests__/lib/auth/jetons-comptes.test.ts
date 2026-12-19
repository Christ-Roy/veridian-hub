/**
 * Jetons OAuth des comptes chiffrés au repos (VER-290) : une connexion ne garde rien, l'envoi Gmail garde des scellés, la conversion
 * et la rotation ne laissent rien en clair.
 */
import { describe, expect, it } from 'vitest';

import { adaptateurSansJetons, ouvrirJeton, rechiffrerComptes, sansJetons, scellerJeton, trousseauJetons } from '@/lib/auth/jetons-comptes';
import { cleNeuve, lireTrousseau } from '@/oidc/jetons.mjs';

type Ligne = { id: string; provider: string; providerAccountId: string; refresh_token: string | null; access_token: string | null; id_token: string | null };

function fausseBase(lignes: Ligne[]) {
  return {
    lignes,
    account: {
      findMany: async () => lignes.filter((l) => l.provider !== 'credentials' && (l.refresh_token || l.access_token || l.id_token)).map((l) => ({ ...l })),
      updateMany: async ({ where, data }: { where: Partial<Ligne>; data: Partial<Ligne> }) => {
        const l = lignes.find((x) => x.id === where.id && x.refresh_token === where.refresh_token && x.access_token === where.access_token && x.id_token === where.id_token);
        if (!l) return { count: 0 };
        Object.assign(l, data);
        return { count: 1 };
      },
    },
    $queryRawUnsafe: async () => [],
  };
}

describe('jetons des comptes', () => {
  it('une connexion OAuth ne garde aucun jeton ; un mot de passe reste intact', () => {
    expect(sansJetons({ type: 'oidc', provider: 'google', access_token: 'a', id_token: 'i', refresh_token: 'r' })).toEqual({ type: 'oidc', provider: 'google', access_token: undefined, id_token: undefined, refresh_token: undefined });
    expect(sansJetons({ type: 'credentials', access_token: '$2b$hash' }).access_token).toBe('$2b$hash');
  });

  it('l\'adaptateur Auth.js branché ne transmet à la base que l\'identité', async () => {
    const recu: unknown[] = [];
    const a = adaptateurSansJetons({ linkAccount: async (c: unknown) => void recu.push(c), getUser: async () => null });
    await a.linkAccount!({ type: 'oidc', provider: 'google', providerAccountId: 's', userId: 'u', access_token: 'ya29', id_token: 'eyJ', refresh_token: '1//r' } as never);
    expect(JSON.stringify(recu)).not.toMatch(/ya29|eyJ|1\/\/r/);
    expect(recu[0]).toMatchObject({ provider: 'google', providerAccountId: 's', userId: 'u' });
  });

  it('conversion : connexion seule vidée, Gmail scellé, rien en clair ; une seconde passe ne touche rien', async () => {
    const db = fausseBase([
      { id: '1', provider: 'google', providerAccountId: 's1', refresh_token: null, access_token: 'ya29.login', id_token: 'eyJ.login' },
      { id: '2', provider: 'google', providerAccountId: 's2', refresh_token: '1//rt-gmail', access_token: 'ya29.gmail', id_token: 'eyJ.gmail' },
      { id: '3', provider: 'credentials', providerAccountId: 'u3', refresh_token: null, access_token: '$2b$10$hash', id_token: null },
    ]);
    expect(await rechiffrerComptes(db as never)).toBe(2);
    const brut = JSON.stringify(db.lignes);
    expect(brut).not.toMatch(/ya29|1\/\/rt|eyJ/);
    expect(db.lignes[0]).toMatchObject({ access_token: null, id_token: null, refresh_token: null });
    expect(ouvrirJeton(db.lignes[1], 'refresh_token', db.lignes[1].refresh_token)).toBe('1//rt-gmail');
    expect(ouvrirJeton(db.lignes[1], 'access_token', db.lignes[1].access_token)).toBe('ya29.gmail');
    expect(db.lignes[2].access_token).toBe('$2b$10$hash');
    expect(await rechiffrerComptes(db as never)).toBe(0);
  });

  it('rotation : clé neuve en tête, tout passe sous elle, l\'ancienne peut partir', async () => {
    const ancienne = trousseauJetons();
    const l = { provider: 'google', providerAccountId: 's9' };
    const db = fausseBase([{ id: '9', ...l, refresh_token: scellerJeton(l, 'refresh_token', 'rt-9', ancienne), access_token: null, id_token: null }]);
    const neuve = cleNeuve('t2');
    const pendant = lireTrousseau(`${neuve},${process.env.JETONS_CLES}`);
    expect(await rechiffrerComptes(db as never, pendant)).toBe(1);
    expect(db.lignes[0].refresh_token).toMatch(/^j1\.t2\./);
    expect(ouvrirJeton(l, 'refresh_token', db.lignes[0].refresh_token, lireTrousseau(neuve))).toBe('rt-9');
  });

  it('sans trousseau, rien ne s\'écrit (jamais un repli en clair)', () => {
    expect(() => trousseauJetons({} as NodeJS.ProcessEnv)).toThrow(/JETONS_CLES/);
  });
});
