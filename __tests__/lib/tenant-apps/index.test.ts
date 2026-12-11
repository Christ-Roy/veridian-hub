/**
 * Tests pour lib/tenant-apps — activation des apps gated par tenant.
 *
 * Couvre :
 *  - isGatedAppKey : twenty/analytics/cms ok, prospection/notifuse rejetés
 *  - getEnabledGatedApps : ne renvoie que les apps enabled=true, filtre les
 *    clés inconnues, fail-safe Set vide sur erreur DB (jamais de fuite)
 *  - setTenantAppEnabled : upsert avec enabledAt/enabledBy quand on active,
 *    null quand on désactive
 */
import { describe, it, expect, vi } from 'vitest';
import {
  isGatedAppKey,
  getEnabledGatedApps,
  setTenantAppEnabled,
  GATED_APP_KEYS,
  ouvertesSelonLignes,
} from '@/lib/tenant-apps';

describe('isGatedAppKey', () => {
  it('accepte les apps gated', () => {
    expect(isGatedAppKey('twenty')).toBe(true);
    expect(isGatedAppKey('analytics')).toBe(true);
    expect(isGatedAppKey('cms')).toBe(true);
  });

  it('rejette les apps grand public et inconnues', () => {
    expect(isGatedAppKey('prospection')).toBe(false);
    expect(isGatedAppKey('notifuse')).toBe(false);
    expect(isGatedAppKey('bidon')).toBe(false);
    expect(isGatedAppKey('')).toBe(false);
  });

  it('GATED_APP_KEYS contient exactement twenty/analytics/cms/academy/builder', () => {
    expect([...GATED_APP_KEYS].sort()).toEqual(['academy', 'analytics', 'builder', 'cms', 'twenty']);
  });
});

describe('getEnabledGatedApps : ouvert par défaut sauf coupure explicite (29/11, VER-279)', () => {
  const avec = (lignes: unknown[]) => ({ tenantApp: { findMany: vi.fn().mockResolvedValue(lignes) } }) as never;

  it('aucune ligne : CRM, Analytics et Academy ouverts ; le CMS (qui s\'éteint) non', async () => {
    const prisma = avec([]);
    const result = await getEnabledGatedApps(prisma, 'uuid-1');
    expect(Array.from(result).sort()).toEqual(['academy', 'analytics', 'builder', 'twenty']);
    // la requête lit toutes les lignes du compte, coupures comprises
    expect((prisma as any).tenantApp.findMany).toHaveBeenCalledWith({ where: { userId: 'uuid-1' }, select: { appKey: true, enabled: true } });
  });

  it('une coupure explicite tient ; le CMS ne s\'ouvre que par une ligne enabled=true', async () => {
    const result = await getEnabledGatedApps(avec([{ appKey: 'academy', enabled: false }, { appKey: 'cms', enabled: true }]), 'uuid-1');
    expect(Array.from(result).sort()).toEqual(['analytics', 'builder', 'cms', 'twenty']);
  });

  it('ajoute ce que son organisation a coché ; une organisation illisible n\'ajoute rien et n\'enlève rien', async () => {
    const p = (organisation: unknown) => ({ tenantApp: { findMany: async () => [{ appKey: 'twenty', enabled: false }, { appKey: 'academy', enabled: false }] }, tenantMember: { findMany: async () => [{ tenantId: 'T' }] }, tenant: { findMany: async () => [{ id: 'T' }] }, organisation }) as never;
    expect(Array.from(await getEnabledGatedApps(p({ findMany: async () => [{ modules: ['crm'] }] }), 'u')).sort()).toEqual(['analytics', 'builder', 'twenty']);
    expect(Array.from(await getEnabledGatedApps(p({ findMany: async () => { throw new Error('x'); } }), 'u'))).toEqual(['analytics', 'builder']);
  });

  it('ignore les clés inconnues retournées par la DB', async () => {
    const result = await getEnabledGatedApps(avec([{ appKey: 'legacy-garbage', enabled: true }]), 'uuid-1');
    expect(result.has('legacy-garbage' as never)).toBe(false);
    expect(result.size).toBe(4);
  });

  it('fail-safe : Set vide sur erreur DB (jamais de fuite d\'app)', async () => {
    const prisma = { tenantApp: { findMany: vi.fn().mockRejectedValue(new Error('db down')) } } as never;
    expect((await getEnabledGatedApps(prisma, 'uuid-1')).size).toBe(0);
  });
});

describe('ouvertesSelonLignes : la seule règle (tableau de bord, rebond, porte MCP, délégation)', () => {
  it('ligne vraie ouvre, ligne fausse coupe, sans ligne le défaut ; une ligne lue sans `enabled` vaut ouverte', () => {
    expect(Array.from(ouvertesSelonLignes(['twenty', 'cms', 'academy', 'analytics'], [{ appKey: 'twenty', enabled: false }, { appKey: 'cms' }])).sort()).toEqual(['academy', 'analytics', 'cms']);
    expect(Array.from(ouvertesSelonLignes(['cms'], []))).toEqual([]);
  });
});

describe('setTenantAppEnabled', () => {
  it('active : upsert avec enabled=true + enabledAt + enabledBy', async () => {
    const upsert = vi.fn().mockResolvedValue({});
    const prisma = { tenantApp: { upsert } } as never;

    const res = await setTenantAppEnabled(prisma, {
      userUuid: 'uuid-1',
      appKey: 'twenty',
      enabled: true,
      actorEmail: 'admin@veridian.site',
    });

    expect(res).toEqual({ appKey: 'twenty', enabled: true });
    const arg = upsert.mock.calls[0][0];
    expect(arg.where).toEqual({ userId_appKey: { userId: 'uuid-1', appKey: 'twenty' } });
    expect(arg.create.enabled).toBe(true);
    expect(arg.create.enabledAt).toBeInstanceOf(Date);
    expect(arg.create.enabledBy).toBe('admin@veridian.site');
    expect(arg.update.enabled).toBe(true);
  });

  it('désactive : enabledAt/enabledBy remis à null', async () => {
    const upsert = vi.fn().mockResolvedValue({});
    const prisma = { tenantApp: { upsert } } as never;

    const res = await setTenantAppEnabled(prisma, {
      userUuid: 'uuid-1',
      appKey: 'analytics',
      enabled: false,
      actorEmail: 'admin@veridian.site',
    });

    expect(res).toEqual({ appKey: 'analytics', enabled: false });
    const arg = upsert.mock.calls[0][0];
    expect(arg.create.enabled).toBe(false);
    expect(arg.create.enabledAt).toBeNull();
    expect(arg.create.enabledBy).toBeNull();
    expect(arg.update.enabledAt).toBeNull();
  });
});
