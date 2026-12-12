import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ErreurCoffre } from '@/lib/coffre/service';
import type { SecretsHub } from '@/lib/coffre/secrets';
import { lireAbonnement, nomAbonnement, poserAbonnement } from '@/lib/evenements/abonnement';

import { secretsMemoire } from '../coffre/secrets-memoire';
import { base } from './fausse';

let db: ReturnType<typeof base>;
let mem: ReturnType<typeof secretsMemoire>;
let journal: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  db = base();
  mem = secretsMemoire();
  journal = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => journal.mockRestore());

describe('abonnement au Worker, sans colonne de secret (12/12)', () => {
  it('le secret part au coffre de l\'organisation ; la ligne n\'en porte aucune colonne ; il se relit', async () => {
    await poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secret: 'whsec_TRES-SECRET' }, mem.secrets);
    expect(JSON.stringify(db.evenementAbonnement.lignes)).not.toContain('TRES-SECRET');
    expect(db.evenementAbonnement.lignes[0]).not.toHaveProperty('secretChiffre');
    expect(mem.valeurs.get(`T\u0000${nomAbonnement('notifuse', 'ws1')}`)).toEqual({ genre: 'abonnement-evenement', valeur: 'whsec_TRES-SECRET' });
    expect(await lireAbonnement(db as never, 'notifuse', 'ws1', mem.secrets)).toEqual({ tenantId: 'T', secret: 'whsec_TRES-SECRET' });
    expect(journal).not.toHaveBeenCalled();
  });

  it('reposer remplace le secret ; un abonnement inconnu rend null', async () => {
    await poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secret: 'un' }, mem.secrets);
    await poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secret: 'deux' }, mem.secrets);
    expect(db.evenementAbonnement.lignes).toHaveLength(1);
    expect((await lireAbonnement(db as never, 'notifuse', 'ws1', mem.secrets))?.secret).toBe('deux');
    expect(await lireAbonnement(db as never, 'notifuse', 'autre', mem.secrets)).toBeNull();
  });

  it('une ligne sans secret au Worker ne rend rien : aucune lecture de colonne', async () => {
    db.evenementAbonnement.lignes.push({ tenantId: 'T', source: 'notifuse', cleExterne: 'ws1' });
    expect(await lireAbonnement(db as never, 'notifuse', 'ws1', mem.secrets)).toBeNull();
  });
});

describe('Worker absent ou refusant : rien n\'est écrit ni lu ailleurs', () => {
  const absent: SecretsHub = {
    lire: async () => { throw new ErreurCoffre('coffre_indisponible', 503); },
    ecrire: async () => { throw new ErreurCoffre('coffre_indisponible', 503); },
  };

  it('la pose lève coffre_indisponible et n\'écrit aucune ligne', async () => {
    await expect(poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secret: 'whsec_TRES-SECRET' }, absent)).rejects.toThrow('coffre_indisponible');
    expect(db.evenementAbonnement.lignes).toHaveLength(0);
  });

  it('la lecture lève coffre_indisponible au lieu de rendre « pas d\'abonnement »', async () => {
    await poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secret: 'whsec_TRES-SECRET' }, mem.secrets);
    await expect(lireAbonnement(db as never, 'notifuse', 'ws1', absent)).rejects.toThrow('coffre_indisponible');
  });

  it('un refus du Worker remonte, en lecture comme en pose', async () => {
    const refuse: SecretsHub = { lire: async () => { throw new ErreurCoffre('sujet_refuse', 403); }, ecrire: async () => { throw new ErreurCoffre('sujet_refuse', 403); } };
    await poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws1', secret: 'x-secret-0123' }, mem.secrets);
    await expect(lireAbonnement(db as never, 'notifuse', 'ws1', refuse)).rejects.toThrow('sujet_refuse');
    await expect(poserAbonnement(db as never, { tenantId: 'T', source: 'notifuse', cleExterne: 'ws2', secret: 'x' }, refuse)).rejects.toThrow('sujet_refuse');
  });
});
