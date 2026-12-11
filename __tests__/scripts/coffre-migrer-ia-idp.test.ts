// @vitest-environment node
// Migrateurs ia_branchements et tenant_idp (VER-284) : lecture, écriture, relecture, vidage seulement si identique.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ ia: [] as Array<Record<string, any>>, idp: [] as Array<Record<string, any>>, requetes: [] as unknown[] }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    iaBranchement: {
      findMany: async (a: any) => { m.requetes.push(a.where); return m.ia.filter((l) => l.moteur === a.where.moteur && l.cleScellee !== ''); },
      update: async ({ where, data }: any) => Object.assign(m.ia.find((x) => x.id === where.id)!, data),
    },
    tenantIdp: {
      findMany: async (a: any) => { m.requetes.push(a.where); return m.idp.filter((l) => l.secretChiffre !== '' && l.protocole !== 'saml'); },
      update: async ({ where, data }: any) => Object.assign(m.idp.find((x) => x.id === where.id)!, data),
    },
  },
}));

import { nomSecretIdp } from '@/lib/federation/idp';
import { nomCleIa } from '@/lib/ia/branchements';
import { chiffrer } from '@/lib/ia/coffre';

import { iaBranchements } from '../../scripts/coffre-migrer/ia_branchements';
import { migrerTable } from '../../scripts/coffre-migrer/moteur';
import { tenantIdp } from '../../scripts/coffre-migrer/tenant_idp';
import { secretsMemoire } from '../lib/coffre/secrets-memoire';

const CLE = 'sk-ant-api03-MIGRE-0123456789abcdef';

beforeEach(() => {
  process.env.VAULT_ENC_KEY = 'k'.repeat(40);
  m.ia = [];
  m.idp = [];
  m.requetes = [];
});

describe('ia_branchements', () => {
  it('migre la clé sous plateforme, vide la colonne, garde empreinte et fin ; seconde passe sans effet ; abonnement ignoré', async () => {
    m.ia = [
      { id: 'b1', hubUserId: 'hub-robert', fournisseur: 'anthropic', moteur: 'cle-api', cleScellee: chiffrer(CLE), cleEmpreinte: 'e', cleFin: 'cdef' },
      { id: 'b2', hubUserId: 'hub-robert', fournisseur: 'claude-abonnement', moteur: 'claude-code-abonnement', cleScellee: '', cleEmpreinte: '', cleFin: '' },
    ];
    const mem = secretsMemoire();
    const r = await migrerTable(iaBranchements, mem.secrets, { dryRun: false });
    expect(r).toMatchObject({ lues: 1, ecrites: 1, verifiees: 1, videes: 1, echecs: [] });
    expect(mem.valeurs.get(`plateforme\u0000${nomCleIa('hub-robert', 'anthropic')}`)).toEqual({ genre: 'cle-ia', valeur: CLE });
    expect(m.ia[0]).toMatchObject({ cleScellee: '', cleEmpreinte: 'e', cleFin: 'cdef' });
    expect(await migrerTable(iaBranchements, mem.secrets, { dryRun: false })).toMatchObject({ lues: 0, ecrites: 0 });
  });

  it('mauvaise VAULT_ENC_KEY : rien ne part, la colonne reste', async () => {
    m.ia = [{ id: 'b1', hubUserId: 'u', fournisseur: 'openai', moteur: 'cle-api', cleScellee: chiffrer(CLE), cleEmpreinte: 'e', cleFin: 'f' }];
    process.env.VAULT_ENC_KEY = 'z'.repeat(40);
    const mem = secretsMemoire();
    const r = await migrerTable(iaBranchements, mem.secrets, { dryRun: false });
    expect(r.echecs).toEqual([{ id: 'b1', raison: 'dechiffrement' }]);
    expect(mem.valeurs.size).toBe(0);
    expect(m.ia[0].cleScellee).not.toBe('');
  });
});

describe('tenant_idp', () => {
  it('migre le secret OIDC sous l\'organisation ; SAML ignoré ; colonne vidée', async () => {
    m.idp = [
      { id: 'i1', tenantId: 'T1', protocole: 'oidc', secretChiffre: chiffrer('secret-oidc-1') },
      { id: 'i2', tenantId: 'T2', protocole: 'saml', secretChiffre: chiffrer('') },
    ];
    const mem = secretsMemoire();
    const r = await migrerTable(tenantIdp, mem.secrets, { dryRun: false });
    expect(r).toMatchObject({ lues: 1, ecrites: 1, videes: 1, echecs: [] });
    expect(mem.valeurs.get(`T1\u0000${nomSecretIdp('T1')}`)).toEqual({ genre: 'secret-idp', valeur: 'secret-oidc-1' });
    expect(m.idp[0].secretChiffre).toBe('');
    expect(m.idp[1].secretChiffre).not.toBe('');
  });

  it('une divergence avec le Worker n\'efface rien', async () => {
    m.idp = [{ id: 'i1', tenantId: 'T1', protocole: 'oidc', secretChiffre: chiffrer('secret-oidc-1') }];
    const mem = secretsMemoire();
    await mem.secrets.ecrire('T1', nomSecretIdp('T1'), 'secret-idp', 'autre-valeur');
    const r = await migrerTable(tenantIdp, mem.secrets, { dryRun: false });
    expect(r.echecs).toEqual([{ id: 'i1', raison: 'divergent' }]);
    expect(m.idp[0].secretChiffre).not.toBe('');
  });
});
