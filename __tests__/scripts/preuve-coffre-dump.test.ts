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
    // Hors des anciennes colonnes : seul le déchiffrement compte (dans une ancienne colonne, toute valeur compte, voir plus bas).
    const r = preuve({ dump: dumpAvec([`x1\t${scelle}`], 'autre_table', 'id, valeur'), vaultAncienne: VAULT_TEST, authSecret: AUTH_TEST });
    expect(r.etat).toBe('zero');
    expect(r.dechiffrables).toBe(0);
  });

  it('oidc_clients (décision du 12/12 : reste au Hub) : compté à part, ce n\'est pas un échec', () => {
    const scelle = chiffrerSecret('secret-client-oidc', { AUTH_SECRET: AUTH_TEST } as NodeJS.ProcessEnv);
    const r = preuve({ dump: dumpAvec([`app-x\t${scelle}`], 'oidc_clients', 'client_id, secret_chiffre'), vaultAncienne: VAULT_TEST, authSecret: AUTH_TEST });
    expect(r.etat).toBe('zero');
    expect(r.dechiffrables).toBe(0);
    expect(r.horsCoffre).toEqual({ oidc_clients: 1 });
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

describe('anciennes colonnes chiffrées (décision du 12/12) : 0 valeur non nulle exigée', () => {
  it('ROUGE : une valeur restée dans une ancienne colonne, même illisible avec nos clés, fait échouer la preuve', () => {
    const scelle = scelleV1('jeton-gmail', VAULT_AUTRE, INFO_LEGACY);
    const r = preuve({ dump: dumpAvec([`c1\t${scelle}\t\\N\t\\N`], 'connexion_externe', 'id, acces_chiffre, refresh_chiffre, attente_chiffre'), vaultAncienne: VAULT_TEST, authSecret: AUTH_TEST });
    expect(r.etat).toBe('trouve');
    expect(r.dechiffrables).toBe(0);
    expect(r.colonnesNonVides).toEqual({ 'connexion_externe.acces_chiffre': 1 });
  });

  it('VERTE : colonnes à NULL ou vides (abonnement : chaîne vide), ou supprimées du dump : zéro', () => {
    const dump = [
      dumpAvec(['c1\t\\N\t\\N\t\\N'], 'connexion_externe', 'id, acces_chiffre, refresh_chiffre, attente_chiffre'),
      dumpAvec(['a1\tT\t'], 'evenement_abonnement', 'id, tenant_id, secret_chiffre'),
      dumpAvec(['i1\tT'], 'ia_branchements', 'id, tenant_id'),
    ].join('\n');
    const r = preuve({ dump, vaultAncienne: VAULT_TEST, authSecret: AUTH_TEST });
    expect(r.etat).toBe('zero');
    expect(r.colonnesNonVides).toEqual({});
  });

  // 12/12, après la migration en prod : les colonnes NOT NULL gardent une MARQUE `coffre:m0` (la référence du secret au Worker).
  it('VERTE : une marque coffre:m0 n\'est pas une valeur : comptée à part, zéro', () => {
    const dump = dumpAvec(['f1\tT\tcoffre:m0\tcoffre:m0'], 'fournisseur_connexions', 'id, tenant_id, acces_chiffre, refresh_chiffre');
    const r = preuve({ dump, vaultAncienne: VAULT_TEST, authSecret: AUTH_TEST });
    expect(r.etat).toBe('zero');
    expect(r.colonnesNonVides).toEqual({});
    expect(r.marques).toEqual({ 'fournisseur_connexions.acces_chiffre': 1, 'fournisseur_connexions.refresh_chiffre': 1 });
  });

  it('ROUGE : à côté d\'une marque, une vraie valeur restée fait toujours échouer (une marque ne couvre rien d\'autre)', () => {
    const dump = dumpAvec(['f1\tT\tcoffre:m0\tun-refresh-oublie', 'f2\tT\tcoffre:m0-faux\t\\N'], 'fournisseur_connexions', 'id, tenant_id, acces_chiffre, refresh_chiffre');
    const r = preuve({ dump, vaultAncienne: VAULT_TEST, authSecret: AUTH_TEST });
    expect(r.etat).toBe('trouve');
    expect(r.colonnesNonVides).toEqual({ 'fournisseur_connexions.refresh_chiffre': 1, 'fournisseur_connexions.acces_chiffre': 1 });
  });
});
