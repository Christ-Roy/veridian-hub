/**
 * VER-279 (Robert, 29/11 : « si je demande de provisionner un compte c'est qu'il doit etre en max ») : la page Facturation d'un
 * compte provisionné dit « Veridian Max, offert », sans grille de prix ni « pas encore d'abonnement ». Mesuré en prod le 30/11 :
 * un compte migré en max voyait la grille et l'essai de 15 jours.
 */
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ metadata: {} as unknown, subs: [] as unknown[] }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/auth/get-user', () => ({ getCurrentUser: async () => ({ id: 'u1', supabaseUserId: 'h1' }), userUuid: () => 'h1' }));
vi.mock('@/lib/federation/session', () => ({ fermeesIci: async () => [], PAGE_ORGANISATION: '/dashboard/organisation' }));
vi.mock('@/lib/stripe/invoices', () => ({ getRecentInvoices: async () => [] }));
vi.mock('@/lib/prisma', () => ({
  prisma: {
    subscription: { findMany: async () => m.subs },
    tenant: { findFirst: async () => ({ metadata: m.metadata }) },
  },
}));
vi.mock('@/components/pricing/PricingGrid', () => ({ PricingGrid: () => <div data-testid="grille-prix" /> }));
vi.mock('@/app/dashboard/billing/StripePortalButton', () => ({ StripePortalButton: () => null }));

import BillingPage from '@/app/dashboard/billing/page';

describe('Facturation d\'un compte provisionné', () => {
  beforeEach(() => { m.metadata = {}; m.subs = []; });
  it('provisionne_max : « Veridian Max, offert », sans grille ni « pas encore d\'abonnement »', async () => {
    m.metadata = { plan_offert: 'provisionne_max' };
    render(await BillingPage());
    expect(screen.getByText('Veridian Max, offert')).toBeTruthy();
    expect(screen.queryByTestId('grille-prix')).toBeNull();
    expect(screen.queryByText(/pas encore d.abonnement/)).toBeNull();
    expect(screen.queryByText(/moyen de paiement/)).toBeNull();
  });
  it('curieux sans abonnement : la grille et « pas encore d\'abonnement », rien d\'offert affiché', async () => {
    render(await BillingPage());
    expect(screen.getByTestId('grille-prix')).toBeTruthy();
    expect(screen.queryByText('Veridian Max, offert')).toBeNull();
  });
});
