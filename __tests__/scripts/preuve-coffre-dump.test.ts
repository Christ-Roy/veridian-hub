// @vitest-environment node
// Épreuve de l'outil de preuve (VER-284) : rouge quand un secret déchiffrable traîne dans le dump, vert sinon, non abouti sans clé.
import { describe, expect, it } from 'vitest';

import { chiffrerSecret } from '@/lib/oidc/secrets-clients';

import { INFO_LEGACY, preuve, scelleV1 } from '../../scripts/preuve-coffre-dump.mjs';

const VAULT_TEST = 'vault-de-test-' + 'x'.repeat(40);
const VAULT_AUTRE = 'autre-vault-' + 'y'.repeat(40);
const AUTH_TEST = 'auth-secret-de-test-' + 'z'.repeat(40);

function dumpAvec(lignes: string[], table = 'ia_branchements', colonnes = 'id, cle_scellee'): string {
  return [`COPY hub_app.${table} (${colonnes}) FROM stdin;`, ...lignes, '\\.', ''].join('\n');
}

describe('preuve du coffre : épreuve rouge puis verte', () => {
  it('ROUGE : un scellé legacy déchiffrable avec la clé gardée est trouvé', () => {
    const scelle = scelleV1('cle-ia-du-client', VAULT_TEST, INFO_LEGACY);
    const r = preuve({ dump: dumpAvec([`x1\t${scelle}`]), vaultAncienne: VAULT_TEST, authSecret: AUTH_TEST });
    expect(r.etat).toBe('trouve');
    expect(r.dechiffrables).toBe(1);
    // Aucune valeur n'est rendue, seulement des comptes.
    expect(JSON.stringify(r)).not.toContain('cle-ia-du-client');
  });

  it('VERTE : le même dump, sans scellé déchiffrable avec les clés restantes, donne zéro', () => {
    const scelle = scelleV1('cle-ia-du-client', VAULT_AUTRE, INFO_LEGACY);
    const r = preuve({ dump: dumpAvec([`x1\t${scelle}`]), vaultAncienne: VAULT_TEST, authSecret: AUTH_TEST });
    expect(r.etat).toBe('zero');
    expect(r.dechiffrables).toBe(0);
  });

  it('ROUGE : un secret d\'organisation chiffré par AUTH_SECRET (clé OIDC) est compté aussi', () => {
    const scelle = chiffrerSecret('secret-client-oidc', { AUTH_SECRET: AUTH_TEST } as NodeJS.ProcessEnv);
    const r = preuve({ dump: dumpAvec([`app-x\t${scelle}`], 'oidc_clients', 'client_id, secret_chiffre'), vaultAncienne: VAULT_TEST, authSecret: AUTH_TEST });
    expect(r.etat).toBe('trouve');
    expect(r.trouves).toEqual({ 'oidc_clients_auth_secret:dechiffrable': 1 });
  });

  it('un scellé v3 (chiffré dans le Worker) n\'est pas déchiffrable avec nos clés : zéro', () => {
    const v3 = 'v3.AAAAAAAAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB.CCCCCCCCCCCCCCCCCCCC.DDDDDDDDDDDDDDDDDDDDDDDDDDDD';
    const r = preuve({ dump: dumpAvec([`x\t${v3}`], 'coffre_secrets', 'id, scelle'), vaultAncienne: VAULT_TEST, authSecret: AUTH_TEST });
    expect(r.etat).toBe('zero');
    expect(r.trouves).toEqual({ 'v3_worker:illisible': 1 });
  });
});

describe('preuve du coffre : non abouti, jamais un zéro vide', () => {
  it('aucune clé : non abouti', () => {
    expect(preuve({ dump: dumpAvec([]) }).etat).toBe('non_abouti');
  });

  it('un dump sans aucun scellé ne prouve rien tant que la méthode n\'a pas déchiffré son canari', () => {
    const r = preuve({ dump: '', vaultAncienne: VAULT_TEST });
    expect(r.etat).toBe('zero');
    expect(r.epreuves).toEqual([{ cle: 'VAULT_ENC_KEY_ANCIENNE', ok: true }]);
  });
});
