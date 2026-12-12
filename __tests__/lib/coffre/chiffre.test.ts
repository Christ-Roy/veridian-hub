import { describe, expect, it } from 'vitest';

import { contexteGenre, empreinte, masquer, ouvrir, sceller, CoffreIndisponible } from '@/lib/coffre/chiffre';
import { chiffrer, dechiffrer } from '@/lib/ia/coffre';

const env = { VAULT_ENC_KEY: 'k'.repeat(43) } as NodeJS.ProcessEnv;
const autre = { VAULT_ENC_KEY: 'z'.repeat(43) } as NodeJS.ProcessEnv;
const VALEUR = 'jeton-ABCDEFGHIJ-0123456789-secret';

describe('coffre d\'organisation : chiffrement par genre', () => {
  it('chiffre puis déchiffre, le scellé ne contient pas la valeur', () => {
    const s = sceller(VALEUR, contexteGenre('jeton-fournisseur'), 'v2', env);
    expect(s.startsWith('v2.')).toBe(true);
    expect(s).not.toContain(VALEUR);
    expect(ouvrir(s, contexteGenre('jeton-fournisseur'), 'v2', env)).toBe(VALEUR);
  });

  it('un scellé d\'un genre ne s\'ouvre pas avec le contexte d\'un autre genre', () => {
    const s = sceller(VALEUR, contexteGenre('cle-ia'), 'v2', env);
    expect(() => ouvrir(s, contexteGenre('cle-api-app'), 'v2', env)).toThrow();
  });

  it('une autre VAULT_ENC_KEY ne déchiffre pas, un scellé altéré est refusé, une mauvaise version aussi', () => {
    const s = sceller(VALEUR, contexteGenre('autre'), 'v2', env);
    expect(() => ouvrir(s, contexteGenre('autre'), 'v2', autre)).toThrow();
    const p = s.split('.');
    p[3] = Buffer.from('altere').toString('base64url');
    expect(() => ouvrir(p.join('.'), contexteGenre('autre'), 'v2', env)).toThrow();
    expect(() => ouvrir(s, contexteGenre('autre'), 'v1', env)).toThrow('format inconnu');
  });

  it('sans VAULT_ENC_KEY : coffre indisponible, jamais un chiffrement faible', () => {
    expect(() => sceller(VALEUR, contexteGenre('autre'), 'v2', {} as NodeJS.ProcessEnv)).toThrow(CoffreIndisponible);
  });

  it('l\'empreinte est keyed et dépend du genre : sans la clé maîtresse, pas de vérification hors ligne', () => {
    const e = empreinte(VALEUR, contexteGenre('autre'), env);
    expect(e).toMatch(/^[0-9a-f]{64}$/);
    expect(e).toBe(empreinte(VALEUR, contexteGenre('autre'), env));
    expect(e).not.toBe(empreinte(VALEUR, contexteGenre('cle-ia'), env));
    expect(e).not.toBe(empreinte(VALEUR, contexteGenre('autre'), autre));
  });

  it('la façade ia reste lisible : ses scellés v1 se déchiffrent toujours', () => {
    const s = chiffrer(VALEUR, env);
    expect(s.startsWith('v1.')).toBe(true);
    expect(dechiffrer(s, env)).toBe(VALEUR);
  });

  it('masquer retire une valeur connue et une clé reconnaissable', () => {
    const t = masquer(`erreur ${VALEUR} et sk-ant-api03-${'q'.repeat(30)}`, [VALEUR]);
    expect(t).not.toContain(VALEUR);
    expect(t).not.toContain('q'.repeat(30));
  });
});
