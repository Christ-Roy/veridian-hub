import { describe, expect, it } from 'vitest';

import { MESSAGE_DECHIFFREMENT } from '@/lib/coffre/chiffre';
import { chiffrer, CoffreIndisponible, dechiffrer, empreinteCle, finDeCle, masquer } from '@/lib/ia/coffre';

const env = { FLUX_COOKIE_KEY: 'k'.repeat(43) } as NodeJS.ProcessEnv;
const autre = { FLUX_COOKIE_KEY: 'z'.repeat(43) } as NodeJS.ProcessEnv;
const CLE = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcdef';

describe('coffre des clés d\'IA', () => {
  it('chiffre puis déchiffre ; le scellé ne contient pas la clé', () => {
    const s = chiffrer(CLE, env);
    expect(s.startsWith('f1.')).toBe(true);
    expect(s).not.toContain(CLE);
    expect(s).not.toContain(CLE.slice(10, 30));
    expect(dechiffrer(s, env)).toBe(CLE);
  });

  it('deux chiffrements de la même clé diffèrent (IV aléatoire)', () => {
    expect(chiffrer(CLE, env)).not.toBe(chiffrer(CLE, env));
  });

  it('une autre FLUX_COOKIE_KEY ne déchiffre pas, un scellé altéré est refusé', () => {
    const s = chiffrer(CLE, env);
    expect(() => dechiffrer(s, autre)).toThrow();
    const parts = s.split('.');
    parts[3] = Buffer.from('altere').toString('base64url');
    expect(() => dechiffrer(parts.join('.'), env)).toThrow();
  });

  it('sans FLUX_COOKIE_KEY : coffre indisponible, jamais un chiffrement faible', () => {
    expect(() => chiffrer(CLE, {} as NodeJS.ProcessEnv)).toThrow(CoffreIndisponible);
    expect(() => chiffrer(CLE, { FLUX_COOKIE_KEY: 'court' } as NodeJS.ProcessEnv)).toThrow(CoffreIndisponible);
  });

  it('seuls les 4 derniers caractères s\'affichent, l\'empreinte ne contient pas la clé', () => {
    expect(finDeCle(CLE)).toBe('cdef');
    expect(empreinteCle(CLE)).toMatch(/^[0-9a-f]{64}$/);
    expect(empreinteCle(CLE)).not.toContain(CLE.slice(0, 12));
  });
});

describe('masquer : fuite provoquée', () => {
  it('une erreur du fournisseur qui cite la clé ressort sans elle', () => {
    const erreur = `401 Unauthorized: invalid x-api-key ${CLE} for org`;
    expect(masquer(erreur, [CLE])).not.toContain(CLE);
  });

  it('une trace du SDK qui recopie les en-têtes ressort sans la clé, même non déclarée', () => {
    const trace = JSON.stringify({ headers: { 'x-api-key': CLE, authorization: `Bearer sk-or-v1-${'q'.repeat(40)}` } });
    const sortie = masquer(trace);
    expect(sortie).not.toContain(CLE);
    expect(sortie).not.toContain('q'.repeat(40));
    expect(sortie).toContain('[clé masquée]');
  });

  it('une clé à forme inconnue mais déclarée est masquée', () => {
    const k = 'mistral-ZZZZYYYYXXXXWWWW1234';
    expect(masquer(`échec avec ${k}`, [k])).toBe('échec avec [clé masquée]');
  });
});

describe('retrait de VAULT_ENC_KEY (12/12, docs/COFFRE.md)', () => {
  const ANCIEN_V1 = `v1.${Buffer.alloc(12, 1).toString('base64url')}.${Buffer.alloc(16, 2).toString('base64url')}.${Buffer.from('x').toString('base64url')}`;

  it('un scellé v1 est REFUSÉ, même avec l\'ancienne clé posée à côté : aucune lecture', () => {
    const avecAncienne = { FLUX_COOKIE_KEY: 'k'.repeat(43), VAULT_ENC_KEY: 'v'.repeat(43) } as NodeJS.ProcessEnv;
    expect(() => dechiffrer(ANCIEN_V1, avecAncienne)).toThrow(MESSAGE_DECHIFFREMENT);
    expect(() => dechiffrer(ANCIEN_V1, env)).toThrow(MESSAGE_DECHIFFREMENT);
  });

  it('VAULT_ENC_KEY posée seule ne scelle rien : refus net, aucun repli', () => {
    const ancienneSeule = { VAULT_ENC_KEY: 'v'.repeat(43) } as NodeJS.ProcessEnv;
    expect(() => chiffrer(CLE, ancienneSeule)).toThrow(CoffreIndisponible);
    expect(() => chiffrer(CLE, ancienneSeule)).toThrow(/FLUX_COOKIE_KEY/);
  });

  it('FLUX_COOKIE_KEY absente : un scellé f1 est refusé net, jamais une erreur non gérée', () => {
    const s = chiffrer(CLE, env);
    expect(() => dechiffrer(s, {} as NodeJS.ProcessEnv)).toThrow(CoffreIndisponible);
  });

  it('un préfixe inconnu est refusé', () => {
    const s = chiffrer(CLE, env).replace(/^f1\./, 'f9.');
    expect(() => dechiffrer(s, env)).toThrow(MESSAGE_DECHIFFREMENT);
  });

  it('CASA 4.1.4 : tout échec de déchiffrement rend le même message, sans détail', () => {
    const bon = chiffrer(CLE, env);
    const p = bon.split('.');
    const cas: string[] = [
      bon.replace(/^f1\./, 'f9.'), // version inconnue
      bon.replace(/^f1\./, 'v1.'), // ancien scellé
      [p[0], p[1], Buffer.alloc(16, 1).toString('base64url'), p[3]].join('.'), // étiquette fausse
      [p[0], p[1], p[2], Buffer.from('altere').toString('base64url')].join('.'), // chiffré altéré
      'pas.un.scelle', // forme
      '', // vide
    ];
    const messages = cas.map((s) => {
      try {
        dechiffrer(s, env);
        return 'ouvert';
      } catch (e) {
        return (e as Error).message;
      }
    });
    expect(new Set(messages)).toEqual(new Set([MESSAGE_DECHIFFREMENT]));
  });
});
