import { beforeEach, describe, expect, it, vi } from 'vitest';

import { installerMagasin, magasinEnMemoire } from '@/lib/auth/compteurs';
import { signalerAtelierInjoignable } from '@/lib/ia/alerte-atelier';

const T0 = 1_795_400_000_000;
const lignesAlerte = (spy: ReturnType<typeof vi.spyOn>) =>
  spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('"flux":"alerte"')).map((l) => JSON.parse(l));

beforeEach(() => {
  vi.restoreAllMocks();
  installerMagasin(magasinEnMemoire());
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('alerte atelier injoignable', () => {
  it('deux échecs rapprochés : une seule alerte critique, sans contenu ni adresse', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await signalerAtelierInjoignable('t1', 'statut_502', T0)).toBe(true);
    expect(await signalerAtelierInjoignable('t1', 'statut_502', T0 + 30_000)).toBe(false);
    const a = lignesAlerte(log);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ gravite: 'critique', evenement: 'ia.atelier_injoignable', detail: { tenant: 't1', cause: 'statut_502' } });
    log.mockRestore();
  });
  it('un autre tenant a sa propre alerte ; la tranche suivante en rouvre une', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await signalerAtelierInjoignable('t1', 'reseau', T0);
    await signalerAtelierInjoignable('t2', 'reseau', T0 + 1000);
    await signalerAtelierInjoignable('t1', 'reseau', T0 + 16 * 60_000);
    expect(lignesAlerte(log)).toHaveLength(3);
    log.mockRestore();
  });
  it('chaque échec est journalisé, même sans alerte', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await signalerAtelierInjoignable('t1', 'reseau', T0);
    await signalerAtelierInjoignable('t1', 'reseau', T0 + 1);
    expect(err.mock.calls.filter((c) => String(c[0]).includes('[ia][atelier] injoignable'))).toHaveLength(2);
    log.mockRestore();
  });
});
