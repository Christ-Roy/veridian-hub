import { describe, expect, it } from 'vitest';

import { contexteGenre, masquer, MESSAGE_DECHIFFREMENT, ouvrirAvec, scellerAvec, CoffreIndisponible } from '@/lib/coffre/chiffre';
import { chiffrer, dechiffrer } from '@/lib/ia/coffre';

const cle = 'k'.repeat(43);
const autre = 'z'.repeat(43);
const env = { FLUX_COOKIE_KEY: cle } as NodeJS.ProcessEnv;
const VALEUR = 'jeton-ABCDEFGHIJ-0123456789-secret';

describe('coffre d\'organisation : chiffrement par genre', () => {
  it('chiffre puis déchiffre, le scellé ne contient pas la valeur', () => {
    const s = scellerAvec(cle, VALEUR, contexteGenre('jeton-fournisseur'), 'v2');
    expect(s.startsWith('v2.')).toBe(true);
    expect(s).not.toContain(VALEUR);
    expect(ouvrirAvec(cle, s, contexteGenre('jeton-fournisseur'), 'v2')).toBe(VALEUR);
  });

  it('un scellé d\'un genre ne s\'ouvre pas avec le contexte d\'un autre genre', () => {
    const s = scellerAvec(cle, VALEUR, contexteGenre('cle-ia'), 'v2');
    expect(() => ouvrirAvec(cle, s, contexteGenre('cle-api-app'), 'v2')).toThrow();
  });

  it('une autre clé ne déchiffre pas, un scellé altéré est refusé, une mauvaise version aussi', () => {
    const s = scellerAvec(cle, VALEUR, contexteGenre('autre'), 'v2');
    expect(() => ouvrirAvec(autre, s, contexteGenre('autre'), 'v2')).toThrow();
    const p = s.split('.');
    p[3] = Buffer.from('altere').toString('base64url');
    expect(() => ouvrirAvec(cle, p.join('.'), contexteGenre('autre'), 'v2')).toThrow();
    expect(() => ouvrirAvec(cle, s, contexteGenre('autre'), 'v1')).toThrow(MESSAGE_DECHIFFREMENT);
  });

  it('CoffreIndisponible ne nomme plus VAULT_ENC_KEY', () => {
    expect(new CoffreIndisponible().message).not.toContain('VAULT_ENC_KEY');
  });

  it('la façade ia scelle en f1 sous FLUX_COOKIE_KEY et relit', () => {
    const s = chiffrer(VALEUR, env);
    expect(s.startsWith('f1.')).toBe(true);
    expect(dechiffrer(s, env)).toBe(VALEUR);
  });

  it('masquer retire une valeur connue et une clé reconnaissable', () => {
    const t = masquer(`erreur ${VALEUR} et sk-ant-api03-${'q'.repeat(30)}`, [VALEUR]);
    expect(t).not.toContain(VALEUR);
    expect(t).not.toContain('q'.repeat(30));
  });
});
