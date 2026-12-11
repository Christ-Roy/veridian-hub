// @vitest-environment node
/** Première connexion OIDC à Builder (30/11) : l'espace naît pour un compte prouvé qui n'en a pas ; jamais sinon. */
import { describe, expect, it, vi } from 'vitest';

import { ouvrirEspaceALaPremiereEntree } from '@/lib/oidc/premiere-entree';

const V = { connecte: true as const, hub_user_id: 'h1', email: 'a@x.fr', email_verified: true, nom: 'A', auth_time: 1, orgs: [], orgs_fermees: [] };
const base = (o: { app?: string; actif?: boolean; coupee?: boolean; metadata?: unknown[] } = {}) => ({
  oidcClient: { findUnique: async () => (o.app ? { app: o.app, actif: o.actif ?? true } : null) },
  tenantApp: { findFirst: async () => (o.coupee ? { enabled: false } : null) },
  tenant: { findMany: async () => (o.metadata ?? []).map((metadata) => ({ metadata })) },
});

describe('ouvrirEspaceALaPremiereEntree', () => {
  it('Builder, compte prouvé sans espace : l\'espace naît (organisation comprise), une fois', async () => {
    const ouvrir = vi.fn(async () => ({ ok: true as const, workspaceId: 'w', created: true }));
    expect(await ouvrirEspaceALaPremiereEntree(base({ app: 'builder' }) as never, 'c', V, { ouvrir: ouvrir as never })).toBe('cree');
    expect(ouvrir).toHaveBeenCalledTimes(1);
    expect((ouvrir.mock.calls[0] as unknown[])[2]).toEqual({ hubUserId: 'h1', email: 'a@x.fr', name: 'A' });
  });
  it('espace déjà là, autre app, client inactif, app coupée, non prouvé, pas connecté : rien n\'est créé', async () => {
    const ouvrir = vi.fn(async () => ({ ok: true as const, workspaceId: 'w', created: true }));
    const d = { ouvrir: ouvrir as never };
    expect(await ouvrirEspaceALaPremiereEntree(base({ app: 'builder', metadata: [{ builder: { workspace_id: 'w' } }] }) as never, 'c', V, d)).toBe('deja');
    expect(await ouvrirEspaceALaPremiereEntree(base({ app: 'analytics' }) as never, 'c', V, d)).toBe('non_concerne');
    expect(await ouvrirEspaceALaPremiereEntree(base({ app: 'builder', actif: false }) as never, 'c', V, d)).toBe('non_concerne');
    expect(await ouvrirEspaceALaPremiereEntree(base({ app: 'builder', coupee: true }) as never, 'c', V, d)).toBe('non_concerne');
    expect(await ouvrirEspaceALaPremiereEntree(base({ app: 'builder' }) as never, 'c', { ...V, email_verified: false }, d)).toBe('non_concerne');
    expect(await ouvrirEspaceALaPremiereEntree(base({ app: 'builder' }) as never, 'c', { connecte: false }, d)).toBe('non_concerne');
    expect(ouvrir).not.toHaveBeenCalled();
  });
  it('échec de l\'app : nommé et journalisé, la connexion continue (jamais levé)', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ouvrir = vi.fn(async () => ({ ok: false as const, error: 'builder_unreachable: x' }));
    expect(await ouvrirEspaceALaPremiereEntree(base({ app: 'builder' }) as never, 'c', V, { ouvrir: ouvrir as never })).toBe('echec: builder_unreachable: x');
    expect(err.mock.calls.some((c) => String(c[0]).includes('[oidc][premiere-entree]'))).toBe(true);
    err.mockRestore();
  });
});
