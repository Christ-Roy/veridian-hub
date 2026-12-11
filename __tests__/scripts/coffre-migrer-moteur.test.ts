// @vitest-environment node
// Migrateur (VER-284, gabarit) : dry-run sans écriture, relecture avant vidage, idempotence, divergence sans effacement.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ lignes: [] as Array<Record<string, unknown>>, mises: [] as Array<{ id: string; data: unknown }> }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    evenementAbonnement: {
      findMany: async ({ where }: { where: { NOT: { secretChiffre: string } } }) => m.lignes.filter((l) => l.secretChiffre !== where.NOT.secretChiffre),
      update: async ({ where, data }: { where: { id: string }; data: unknown }) => {
        m.mises.push({ id: where.id, data });
        const l = m.lignes.find((x) => x.id === where.id);
        if (l) Object.assign(l, data);
        return l;
      },
    },
  },
}));

import { chiffrer } from '@/lib/ia/coffre';
import { nomAbonnement } from '@/lib/evenements/abonnement';
import { secretsMemoire } from '../lib/coffre/secrets-memoire';
import { evenementAbonnement } from '../../scripts/coffre-migrer/evenement_abonnement';
import { migrerTable, type TableMigration } from '../../scripts/coffre-migrer/moteur';

const env = { VAULT_ENC_KEY: 'k'.repeat(40) } as NodeJS.ProcessEnv;
const T = 'org-test-1';

/** Table de test : valeurs en clair dans la ligne, déchiffrement simulé, vidage qui retire la ligne. */
function tableTest(lignes: Array<{ id: string; valeur: string; illisible?: boolean }>) {
  let vues = lignes.slice();
  const t: TableMigration<{ id: string; valeur: string; illisible?: boolean }> = {
    table: 'test',
    async lignes() {
      return vues;
    },
    id: (l) => l.id,
    organisation: () => T,
    nom: (l) => `nom-${l.id}`,
    genre: () => 'autre',
    app: () => null,
    valeurLegacy(l) {
      if (l.illisible) throw new Error('illisible');
      return l.valeur;
    },
    async vider(l) {
      vues = vues.filter((x) => x.id !== l.id);
    },
  };
  return { t, restantes: () => vues.length };
}

beforeEach(() => {
  m.lignes = [];
  m.mises = [];
  // La table lit VAULT_ENC_KEY dans l'environnement du processus, comme en production.
  process.env.VAULT_ENC_KEY = 'k'.repeat(40);
});

describe('moteur : dry-run et écriture', () => {
  it('dry-run : lit, déchiffre, n\'écrit rien et ne vide rien', async () => {
    const { t, restantes } = tableTest([{ id: 'a', valeur: 'valeur-aaa-111' }]);
    const mem = secretsMemoire();
    const r = await migrerTable(t, mem.secrets, { dryRun: true });
    expect(r).toMatchObject({ lues: 1, ecrites: 0, verifiees: 0, videes: 0, echecs: [] });
    expect(mem.valeurs.size).toBe(0);
    expect(restantes()).toBe(1);
  });

  it('exécution : écrit, relit, vérifie, vide ; une seconde passe ne réécrit rien', async () => {
    const { t, restantes } = tableTest([{ id: 'a', valeur: 'valeur-aaa-111' }, { id: 'b', valeur: 'valeur-bbb-222' }]);
    const mem = secretsMemoire();
    const r1 = await migrerTable(t, mem.secrets, { dryRun: false });
    expect(r1).toMatchObject({ lues: 2, ecrites: 2, verifiees: 2, videes: 2, echecs: [] });
    expect(restantes()).toBe(0);
    expect(mem.valeurs.get(`${T}\u0000nom-a`)?.valeur).toBe('valeur-aaa-111');
    const r2 = await migrerTable(t, mem.secrets, { dryRun: false });
    expect(r2).toMatchObject({ lues: 0, ecrites: 0, videes: 0 });
    expect(mem.valeurs.size).toBe(2);
  });

  it('un scellé illisible : compté en échec, rien d\'écrit, rien de vidé', async () => {
    const { t, restantes } = tableTest([{ id: 'x', valeur: '', illisible: true }]);
    const mem = secretsMemoire();
    const r = await migrerTable(t, mem.secrets, { dryRun: false });
    expect(r.echecs).toEqual([{ id: 'x', raison: 'dechiffrement' }]);
    expect(mem.valeurs.size).toBe(0);
    expect(restantes()).toBe(1);
  });

  it('une divergence avec le Worker n\'efface rien : la colonne reste, le cas est signalé', async () => {
    const { t, restantes } = tableTest([{ id: 'a', valeur: 'valeur-ancienne-1' }]);
    const mem = secretsMemoire();
    await mem.secrets.ecrire(T, 'nom-a', 'autre', 'valeur-differente-9');
    const r = await migrerTable(t, mem.secrets, { dryRun: false });
    expect(r.echecs).toEqual([{ id: 'a', raison: 'divergent' }]);
    expect(r.videes).toBe(0);
    expect(restantes()).toBe(1);
  });
});

describe('table evenement_abonnement (gabarit)', () => {
  it('migre le secret de l\'abonnement au coffre, vide la colonne, et garde la ligne', async () => {
    m.lignes = [{ id: 'abo1', tenantId: T, source: 'notifuse', cleExterne: 'ws1', secretChiffre: chiffrer('whsec_MIGRE', env) }];
    const mem = secretsMemoire();
    const r = await migrerTable(evenementAbonnement, mem.secrets, { dryRun: false });
    expect(r).toMatchObject({ lues: 1, ecrites: 1, verifiees: 1, videes: 1, echecs: [] });
    expect(mem.valeurs.get(`${T}\u0000${nomAbonnement('notifuse', 'ws1')}`)).toEqual({ genre: 'abonnement-evenement', valeur: 'whsec_MIGRE' });
    expect(m.mises).toEqual([{ id: 'abo1', data: { secretChiffre: '' } }]);
    expect(m.lignes[0].tenantId).toBe(T);
  });

  it('avec une mauvaise VAULT_ENC_KEY, rien ne part et la colonne reste', async () => {
    m.lignes = [{ id: 'abo1', tenantId: T, source: 'notifuse', cleExterne: 'ws1', secretChiffre: chiffrer('whsec_MIGRE', env) }];
    const mem = secretsMemoire();
    const sans = process.env.VAULT_ENC_KEY;
    process.env.VAULT_ENC_KEY = 'z'.repeat(40);
    try {
      const r = await migrerTable(evenementAbonnement, mem.secrets, { dryRun: false });
      expect(r.echecs).toEqual([{ id: 'abo1', raison: 'dechiffrement' }]);
      expect(mem.valeurs.size).toBe(0);
      expect(m.mises).toEqual([]);
    } finally {
      process.env.VAULT_ENC_KEY = sans;
    }
  });
});
