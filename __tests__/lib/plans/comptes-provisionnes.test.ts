/**
 * VER-279 : la liste des comptes provisionnés (lecture seule) et le plan de migration, sur des données simulées.
 */
import { describe, expect, it } from 'vitest';

import { assembler, planDeMigration, type Lectures } from '@/lib/plans/comptes-provisionnes';

const J = (s: string) => new Date(s);
const MARQUE = { plan_offert: 'provisionne_max', provisionne: { origine: 'cli', par: 'token:ADMIN_SECRET', le: '2026-11-29T10:00:00.000Z' }, notifuse_plan_source: 'provisionne_max' };

/** Six comptes : admin (journal), admin abonné Stripe, provisionné (marque), internal, inscription publique, batterie. */
const lectures = (): Lectures => ({
  audits: [
    { targetId: 'u-admin', payload: { already_existed: false }, createdAt: J('2026-10-01') },
    { targetId: 'u-stripe', payload: { already_existed: false }, createdAt: J('2026-10-02') },
    { targetId: 'u-interne', payload: { already_existed: false }, createdAt: J('2026-10-03') },
    { targetId: 'u-public', payload: { already_existed: true }, createdAt: J('2026-10-04') }, // users:create sur un compte inscrit seul
    { targetId: 'u-e2e', payload: { already_existed: false }, createdAt: J('2026-10-05') },
  ],
  users: [
    { id: 'u-admin', email: 'admin-cree@exemple.fr', supabaseUserId: 'h-admin', createdAt: J('2026-10-01') },
    { id: 'u-stripe', email: 'abonne@exemple.fr', supabaseUserId: 'h-stripe', createdAt: J('2026-10-02') },
    { id: 'u-interne', email: 'equipe@exemple.fr', supabaseUserId: 'h-interne', createdAt: J('2026-10-03') },
    { id: 'u-public', email: 'curieux@exemple.fr', supabaseUserId: 'h-public', createdAt: J('2026-09-01') },
    { id: 'u-e2e', email: 'e2e-sso-x1@veridian.site', supabaseUserId: 'h-e2e', createdAt: J('2026-10-05') },
    { id: 'u-marque', email: 'nouveau@exemple.fr', supabaseUserId: 'h-marque', createdAt: J('2026-11-29') },
  ],
  tenants: [
    { id: 't-admin', userId: 'h-admin', metadata: { crm: {}, crm_plan: 'free', crm_plan_source: 'freemium' }, notifusePlan: 'free', prospectionPlan: null, createdAt: J('2026-10-01') },
    { id: 't-stripe', userId: 'h-stripe', metadata: { analytics_plan: 'pro', analytics_plan_source: 'stripe' }, notifusePlan: 'pro', prospectionPlan: 'pro', createdAt: J('2026-10-02') },
    { id: 't-interne', userId: 'h-interne', metadata: { notifuse_plan_source: 'internal' }, notifusePlan: 'internal', prospectionPlan: 'business', createdAt: J('2026-10-03') },
    { id: 't-public', userId: 'h-public', metadata: {}, notifusePlan: 'free', prospectionPlan: null, createdAt: J('2026-09-01') },
    { id: 't-marque', userId: 'h-marque', metadata: MARQUE, notifusePlan: 'enterprise', prospectionPlan: 'enterprise', createdAt: J('2026-11-29') },
  ],
  subs: [
    { userId: 'h-stripe', status: 'active' },
    { userId: 'h-admin', status: 'canceled' },
  ],
});

describe('assembler : qui est un compte provisionné', () => {
  it('journal admin et marque : oui ; inscription publique et batterie : non', () => {
    const ids = assembler(lectures()).map((c) => c.hub_user_id);
    expect(ids).toEqual(['h-admin', 'h-stripe', 'h-interne', 'h-marque']);
    expect(ids).not.toContain('h-public');
    expect(ids).not.toContain('h-e2e');
  });

  it('administrateur de plateforme inscrit seul (Robert, 30/11) : oui, preuve admin_plateforme, migré ; un curieux non ; une batterie jamais', () => {
    const l = { ...lectures(), admins: new Set(['h-public', 'h-e2e']) };
    const c = assembler(l).find((x) => x.hub_user_id === 'h-public');
    expect(c?.preuve).toBe('admin_plateforme');
    expect(assembler(l).map((x) => x.hub_user_id)).not.toContain('h-e2e');
    expect(planDeMigration(assembler(l)).a_migrer).toContain('h-public');
    expect(assembler(lectures()).map((x) => x.hub_user_id)).not.toContain('h-public');
  });

  it('sans adresse par défaut, avec sur demande', () => {
    expect(JSON.stringify(assembler(lectures()))).not.toMatch(/@/);
    expect(assembler(lectures(), { adresses: true }).find((c) => c.hub_user_id === 'h-admin')?.email).toBe('admin-cree@exemple.fr');
  });

  it('plan par app et sa source ; plan offert distingué (provisionne_max ≠ internal) ; Stripe en cours marqué, annulé non', () => {
    const c = Object.fromEntries(assembler(lectures()).map((x) => [x.hub_user_id, x]));
    expect(c['h-admin'].plans.crm).toEqual({ plan: 'free', source: 'freemium' });
    expect(c['h-admin'].stripe).toEqual({ en_cours: false, statuts: ['canceled'] });
    expect(c['h-stripe'].stripe.en_cours).toBe(true);
    expect(c['h-stripe'].plans.analytics).toEqual({ plan: 'pro', source: 'stripe' });
    expect([c['h-interne'].plan_offert, c['h-marque'].plan_offert, c['h-admin'].plan_offert]).toEqual(['internal', 'provisionne_max', null]);
    expect(c['h-marque'].preuve).toBe('marque');
    expect(c['h-admin'].preuve).toBe('journal');
    expect(c['h-marque'].plans.notifuse).toEqual({ plan: 'enterprise', source: 'provisionne_max' });
  });
});

describe('planDeMigration : --sauf-stripe', () => {
  it('migre seulement le compte admin sans abonnement ni plan offert ; saute Stripe en cours, déjà provisionné, internal', () => {
    const plan = planDeMigration(assembler(lectures()));
    expect(plan.a_migrer).toEqual(['h-admin']);
    expect(plan.sautes).toEqual([
      { hub_user_id: 'h-stripe', raison: 'stripe_en_cours' },
      { hub_user_id: 'h-interne', raison: 'plan_offert_autre' },
      { hub_user_id: 'h-marque', raison: 'deja_provisionne' },
    ]);
  });

  it('exclure passe avant tout : le compte libre exclu est sauté, raison exclu', () => {
    const plan = planDeMigration(assembler(lectures()), { exclure: ['h-admin'] });
    expect(plan.a_migrer).toEqual([]);
    expect(plan.sautes).toContainEqual({ hub_user_id: 'h-admin', raison: 'exclu' });
  });
  it('trialing, past_due, unpaid comptent comme en cours ; incomplete_expired non', () => {
    for (const status of ['trialing', 'past_due', 'unpaid']) {
      const l = lectures();
      l.subs = [{ userId: 'h-admin', status }, { userId: 'h-stripe', status: 'active' }];
      expect(planDeMigration(assembler(l)).a_migrer, status).toEqual([]);
    }
    const l = lectures();
    l.subs = [{ userId: 'h-admin', status: 'incomplete_expired' }, { userId: 'h-stripe', status: 'active' }];
    expect(planDeMigration(assembler(l)).a_migrer).toEqual(['h-admin']);
  });
});
