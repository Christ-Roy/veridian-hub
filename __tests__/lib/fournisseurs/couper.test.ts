/**
 * Couper un fournisseur (VER-291) : révoqué chez Google, ligne effacée, secret oublié au coffre. Microsoft : effacé, sans point de révocation.
 */
import { describe, expect, it, vi } from 'vitest';

import { sceller } from '@/lib/coffre/versions';
import { emplacementConnexion } from '@/lib/fournisseurs/connexion';
import { couperFournisseur, couperTousLesFournisseurs } from '@/lib/fournisseurs/couper';

function coffre() {
  const m = new Map<string, string>();
  return {
    m,
    lire: async (o: string, n: string) => m.get(`${o}/${n}`) ?? null,
    ecrire: async (o: string, n: string, _g: string, v: string) => void m.set(`${o}/${n}`, v),
    supprimer: async (o: string, n: string) => m.delete(`${o}/${n}`),
  };
}

type L = { id: string; tenantId: string; fournisseur: string; accesChiffre: string | null; refreshChiffre: string };
function base(lignes: L[]) {
  return {
    lignes,
    fournisseurConnexion: {
      findMany: async ({ where }: { where: { tenantId: string | { in: string[] }; fournisseur?: string } }) =>
        lignes.filter((l) => (typeof where.tenantId === 'string' ? l.tenantId === where.tenantId : where.tenantId.in.includes(l.tenantId)) && (!where.fournisseur || l.fournisseur === where.fournisseur)),
      deleteMany: async ({ where }: { where: { id: string; refreshChiffre: string } }) => {
        const i = lignes.findIndex((l) => l.id === where.id && l.refreshChiffre === where.refreshChiffre);
        if (i < 0) return { count: 0 };
        lignes.splice(i, 1);
        return { count: 1 };
      },
    },
  };
}

describe('couperFournisseur', () => {
  it('Google : le jeton de renouvellement est révoqué chez Google, la ligne et le secret partent', async () => {
    const s = coffre();
    const marque = await sceller(s, emplacementConnexion('t1', 'google'), { acces: 'ya29.a', refresh: '1//r' });
    const db = base([{ id: 'c1', tenantId: 't1', fournisseur: 'google', accesChiffre: marque, refreshChiffre: marque }]);
    const fetchImpl = vi.fn(async () => new Response('', { status: 200 }));
    expect(await couperFournisseur(db as never, 't1', 'google', { fetchImpl: fetchImpl as never }, s)).toEqual({ effacees: 1, revocation: 'faite' });
    expect(fetchImpl).toHaveBeenCalledWith('https://oauth2.googleapis.com/revoke', expect.objectContaining({ body: 'token=1%2F%2Fr' }));
    expect(db.lignes).toEqual([]);
    expect(s.m.size).toBe(0);
  });
  it('Google refuse la révocation : la ligne part quand même, le refus est dit', async () => {
    const s = coffre();
    const marque = await sceller(s, emplacementConnexion('t1', 'google'), { acces: null, refresh: '1//r' });
    const db = base([{ id: 'c1', tenantId: 't1', fournisseur: 'google', accesChiffre: marque, refreshChiffre: marque }]);
    const r = await couperFournisseur(db as never, 't1', 'google', { fetchImpl: (async () => new Response('', { status: 503 })) as never }, s);
    expect(r).toEqual({ effacees: 1, revocation: 'refusee' });
  });
  it('Microsoft : pas de point de révocation, effacé chez nous ; toutes les connexions d\'un compte partent', async () => {
    const s = coffre();
    const m1 = await sceller(s, emplacementConnexion('t1', 'microsoft'), { acces: 'a', refresh: 'r' });
    const m2 = await sceller(s, emplacementConnexion('t2', 'google'), { acces: 'a', refresh: 'r2' });
    const db = base([
      { id: 'c1', tenantId: 't1', fournisseur: 'microsoft', accesChiffre: m1, refreshChiffre: m1 },
      { id: 'c2', tenantId: 't2', fournisseur: 'google', accesChiffre: m2, refreshChiffre: m2 },
      { id: 'c3', tenantId: 'autre', fournisseur: 'google', accesChiffre: null, refreshChiffre: 'x' },
    ]);
    const fetchImpl = vi.fn(async () => new Response('', { status: 400 }));
    const r = await couperTousLesFournisseurs(db as never, ['t1', 't2'], { fetchImpl: fetchImpl as never }, s);
    expect(r).toEqual(expect.arrayContaining([{ effacees: 1, revocation: 'sans_point' }, { effacees: 1, revocation: 'faite' }]));
    expect(db.lignes.map((l) => l.id)).toEqual(['c3']);
  });
});
