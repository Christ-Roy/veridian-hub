/**
 * VER-279 : un curieux qui s'inscrit seul a TOUT ouvert, borné par le seul freemium. Pas de porte fermée par défaut.
 * L'inscription publique tourne pour de vrai ; la base est simulée et ne connaît PAS les tenants : si l'inscription tentait de
 * provisionner en max, elle échouerait (500) et le test le verrait.
 */
import { describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => new Map<string, { id: string; email: string; name: string | null }>());
vi.mock('@/lib/prisma', () => ({
  prisma: {
    userEmail: { findFirst: async () => null },
    user: {
      findUnique: async ({ where }: { where: { email: string } }) => store.get(where.email) ?? null,
      create: async ({ data }: { data: { id: string; email: string } }) => {
        const u = { id: data.id, email: data.email, name: null };
        store.set(data.email, u);
        return u;
      },
    },
  },
}));
vi.mock('@/lib/auth/email-proof', () => ({ issueEmailProof: vi.fn(async () => true) }));
vi.mock('@/lib/workspace/provision', () => ({ provisionDefaultWorkspace: vi.fn(async () => ({ workspaceId: 'w', created: true, workspaceName: 'w' })) }));
vi.mock('@/lib/analytics/track-event', () => ({ trackGoal: vi.fn(), hubSessionId: () => 's' }));

import { etatApps } from '@/lib/apps/apps-ouvertes';
import { connecteursOuverts } from '@/lib/connecteurs/registre';
import { choisirPlanInitial, estPlanOffert } from '@/lib/plans/app-plan';
import { getEnabledGatedApps } from '@/lib/tenant-apps';

describe('curieux : inscription publique, tout ouvert, freemium', () => {
  it('s\'inscrit sans aucune marque de provision ; CRM, Analytics, Academy, connecteurs ouverts ; aucun plan offert', async () => {
    const { POST } = await import('@/app/api/auth/signup/route');
    const res = await POST({ json: async () => ({ email: 'curieux@exemple.fr', password: 'Password1!', hp_reference: '' }), headers: new Headers({ 'x-forwarded-for': '10.98.0.7' }) } as never);
    expect(res.status).toBe(201);
    const { id } = await res.json();

    const ouvertes = await getEnabledGatedApps({ tenantApp: { findMany: async () => [] } } as never, id);
    expect(Array.from(ouvertes).sort()).toEqual(['academy', 'analytics', 'builder', 'twenty']);
    const etat = etatApps({ tenant: null, activees: ouvertes, env: { CRM_API_URL: 'https://crm', ACADEMY_API_URL: 'https://academy' } as never });
    expect([etat.crm, etat.academy, etat.analytics, etat.cms]).toEqual([true, true, true, false]);
    expect(connecteursOuverts(id, {} as never), 'connexions extérieures ouvertes sans réglage').toBe(true);

    // Freemium : aucun plan offert, rien d'immunisé ; l'espace qui naît reste en free (lib/apps/espace-app.ts, noté `freemium`).
    expect(choisirPlanInitial({}, 'crm')).toBeNull();
    expect(estPlanOffert({}, 'analytics')).toBe(false);
  });
});
