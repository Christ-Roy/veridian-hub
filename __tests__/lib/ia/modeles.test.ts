/** Modèles du fournisseur de la clé (BYO key) : honorés, alias résolus, refus d'un autre fournisseur, clé jamais en cache ni journal. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ALIAS_MODELES, empreinteCache, resoudreAlias, resoudreModele, viderCacheModeles } from '@/lib/ia/modeles';

const CLE = 'sk-ant-SECRETSECRETSECRET1234';
const liste = (...ids: string[]) => vi.fn(async () => Response.json({ data: ids.map((id) => ({ id })) })) as unknown as typeof fetch;
const ANTH = ['claude-sonnet-4-5-20250929', 'claude-opus-4-5', 'claude-opus-4-1-20250805', 'claude-sonnet-5-5', 'claude-haiku-4-5'];
const b = { fournisseur: 'anthropic' as const, modele: 'claude-sonnet-5-5', cle: CLE };

beforeEach(() => viderCacheModeles());

describe('resoudreModele', () => {
  it('veridian-auto et absent : le modèle du branchement, sans appel réseau', async () => {
    const f = liste();
    expect(await resoudreModele('veridian-auto', b, f)).toEqual({ modele: 'claude-sonnet-5-5' });
    expect(await resoudreModele(undefined, b, f)).toEqual({ modele: 'claude-sonnet-5-5' });
    expect(f).not.toHaveBeenCalled();
  });
  it('modèle du bon fournisseur : honoré', async () => {
    expect(await resoudreModele('claude-opus-4-5', b, liste(...ANTH))).toEqual({ modele: 'claude-opus-4-5' });
  });
  it("modèle d'un autre fournisseur : refus modele_hors_branchement qui nomme le fournisseur", async () => {
    const r = await resoudreModele('gpt-5.1', b, liste(...ANTH));
    expect(r).toMatchObject({ refus: 'modele_hors_branchement' });
    expect((r as { message: string }).message).toContain('Anthropic');
  });
  it('alias résolu vers la version la plus haute, sans date', async () => {
    expect(await resoudreModele('claude-opus', b, liste(...ANTH))).toEqual({ modele: 'claude-opus-4-5' });
    expect(await resoudreModele('claude-sonnet', b, liste(...ANTH))).toEqual({ modele: 'claude-sonnet-5-5' });
  });
  it('alias sans correspondance chez ce fournisseur : refus', async () => {
    expect(await resoudreModele('gpt', b, liste(...ANTH))).toMatchObject({ refus: 'modele_hors_branchement' });
  });
  it('liste injoignable : modeles_indisponibles, pas un faux accord', async () => {
    const f = vi.fn(async () => new Response('x', { status: 500 })) as unknown as typeof fetch;
    expect(await resoudreModele('claude-opus-4-5', b, f)).toMatchObject({ refus: 'modeles_indisponibles' });
  });
  it('la liste est interrogée avec la clé du client, puis gardée en cache (1 appel)', async () => {
    const f = liste(...ANTH);
    await resoudreModele('claude-opus-4-5', b, f);
    await resoudreModele('claude-haiku', b, f);
    expect(f).toHaveBeenCalledTimes(1);
    expect(JSON.stringify((f as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][1])).toContain(CLE);
  });
  it("la clé n'apparaît ni dans la clé de cache ni dans un journal", async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const f = vi.fn(async () => {
      throw new Error(`connect ECONNREFUSED avec ${CLE}`);
    }) as unknown as typeof fetch;
    await resoudreModele('claude-opus', b, f);
    expect(empreinteCache('anthropic', CLE)).not.toContain(CLE);
    expect(empreinteCache('anthropic', CLE)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(err.mock.calls)).not.toContain(CLE);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('resoudreAlias', () => {
  it('gpt ignore les variantes mini/audio', () => {
    expect(resoudreAlias('gpt', ['gpt-5.1-mini', 'gpt-5.1', 'gpt-4o', 'gpt-5.1-audio-preview'])).toBe('gpt-5.1');
  });
  it('OpenRouter : préfixe fournisseur', () => {
    expect(resoudreAlias('claude-sonnet', ['anthropic/claude-sonnet-4.5', 'anthropic/claude-sonnet-5.5', 'openai/gpt-5'])).toBe('anthropic/claude-sonnet-5.5');
  });
  it('la table est documentée', () => {
    for (const a of Object.values(ALIAS_MODELES)) expect(a.doc.length).toBeGreaterThan(5);
  });
});
