import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { chiffrer } from '@/lib/ia/coffre';
import { ErreurCoffre } from '@/lib/coffre/service';
import type { SecretsHub } from '@/lib/coffre/secrets';
import { lireAbonnement, nomAbonnement, poserAbonnement } from '@/lib/evenements/abonnement';

import { secretsMemoire } from '../coffre/secrets-memoire';
import { base } from './fausse';

const env = { NODE_ENV: 'test', VAULT_ENC_KEY: 'k'.repeat(40) } as NodeJS.ProcessEnv;
let db: ReturnType<typeof base>;
let mem: ReturnType<typeof secretsMemoire>;
let journal: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  db = base();
  mem = secretsMemoire();
  journal = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => journal.mockRestore());

describe('abonnement porté au Worker', () => {
  it('le secret part au coffre de l\'organisation ; la colonne chiffrée reste vide ; il se relit', async () => {
    await poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secret: 'whsec_TRES-SECRET' }, env, mem.secrets);
    expect(JSON.stringify(db.evenementAbonnement.lignes)).not.toContain('TRES-SECRET');
    expect(db.evenementAbonnement.lignes[0].secretChiffre).toBe('');
    expect(mem.valeurs.get(`T\u0000${nomAbonnement('notifuse', 'ws1')}`)).toEqual({ genre: 'abonnement-evenement', valeur: 'whsec_TRES-SECRET' });
    expect(await lireAbonnement(db as never, 'notifuse', 'ws1', env, mem.secrets)).toEqual({ tenantId: 'T', secret: 'whsec_TRES-SECRET' });
    expect(journal).not.toHaveBeenCalled();
  });

  it('reposer remplace le secret ; un abonnement inconnu rend null', async () => {
    await poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secret: 'un' }, env, mem.secrets);
    await poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secret: 'deux' }, env, mem.secrets);
    expect(db.evenementAbonnement.lignes).toHaveLength(1);
    expect((await lireAbonnement(db as never, 'notifuse', 'ws1', env, mem.secrets))?.secret).toBe('deux');
    expect(await lireAbonnement(db as never, 'notifuse', 'autre', env, mem.secrets)).toBeNull();
  });
});

describe('repli de lecture pendant la bascule', () => {
  it('sans secret au Worker, la colonne chiffrée sert, avec une ligne [coffre][legacy]', async () => {
    db.evenementAbonnement.lignes.push({ tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secretChiffre: chiffrer('ancien-secret', env) });
    expect(await lireAbonnement(db as never, 'notifuse', 'ws1', env, mem.secrets)).toEqual({ tenantId: 'T', secret: 'ancien-secret' });
    expect(journal).toHaveBeenCalledTimes(1);
    expect(String(journal.mock.calls[0][0])).toContain('[coffre][legacy]');
    expect(String(journal.mock.calls[0][0])).not.toContain('ancien-secret');
  });

  it('une colonne legacy illisible (clé changée) lève, sans secret de remplacement', async () => {
    db.evenementAbonnement.lignes.push({ tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secretChiffre: chiffrer('ancien-secret', env) });
    await expect(lireAbonnement(db as never, 'notifuse', 'ws1', { ...env, VAULT_ENC_KEY: 'z'.repeat(40) }, mem.secrets)).rejects.toThrow();
  });

  it('le Worker est prioritaire : pas de repli, pas de journal', async () => {
    db.evenementAbonnement.lignes.push({ tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secretChiffre: chiffrer('ancien-secret', env) });
    await mem.secrets.ecrire('T', nomAbonnement('notifuse', 'ws1'), 'abonnement-evenement', 'nouveau-secret');
    expect((await lireAbonnement(db as never, 'notifuse', 'ws1', env, mem.secrets))?.secret).toBe('nouveau-secret');
    expect(journal).not.toHaveBeenCalled();
  });
});

describe('Worker pas encore déployé (COFFRE_WORKER_URL absente) : la prod ne casse pas', () => {
  const absent: SecretsHub = {
    lire: async () => {
      throw new ErreurCoffre('coffre_indisponible', 503);
    },
    ecrire: async () => {
      throw new ErreurCoffre('coffre_indisponible', 503);
    },
  };

  it('la lecture retombe sur la colonne chiffrée, avec une ligne [coffre][legacy]', async () => {
    db.evenementAbonnement.lignes.push({ tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secretChiffre: chiffrer('ancien-secret', env) });
    expect(await lireAbonnement(db as never, 'notifuse', 'ws1', env, absent)).toEqual({ tenantId: 'T', secret: 'ancien-secret' });
    expect(String(journal.mock.calls.at(-1)?.[0])).toContain('[coffre][legacy]');
  });

  it('la pose écrit l\'ancienne colonne chiffrée (relue ensuite), jamais en clair', async () => {
    await poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secret: 'whsec_TRES-SECRET' }, env, absent);
    expect(JSON.stringify(db.evenementAbonnement.lignes)).not.toContain('TRES-SECRET');
    expect(db.evenementAbonnement.lignes[0].secretChiffre).not.toBe('');
    expect((await lireAbonnement(db as never, 'notifuse', 'ws1', env, absent))?.secret).toBe('whsec_TRES-SECRET');
  });

  it('une autre erreur du Worker (refus) n\'est pas masquée par le repli', async () => {
    const refuse: SecretsHub = { lire: async () => { throw new ErreurCoffre('sujet_refuse', 403); }, ecrire: async () => { throw new ErreurCoffre('sujet_refuse', 403); } };
    db.evenementAbonnement.lignes.push({ tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secretChiffre: chiffrer('ancien-secret', env) });
    await expect(lireAbonnement(db as never, 'notifuse', 'ws1', env, refuse)).rejects.toThrow('sujet_refuse');
    await expect(poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws2', secret: 'x' }, env, refuse)).rejects.toThrow('sujet_refuse');
  });
});
