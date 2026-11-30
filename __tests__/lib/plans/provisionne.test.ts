/**
 * VER-279 : la règle « provisionné » (lib/plans/provisionne.ts) et sa place dans le choix des plans (lib/plans/app-plan.ts).
 */
import { describe, expect, it } from 'vitest';

import { choisirPlanInitial, clesPlanFreemium, estPlanOffert, isAppPlan } from '@/lib/plans/app-plan';
import {
  clesDeMarque,
  doitProvisionner,
  estProvisionneMax,
  marqueProvision,
  origineDe,
  PROJECTION_PROVISIONNE_MAX,
} from '@/lib/plans/provisionne';

const MARQUE = { origine: 'cli' as const, par: 'token:ADMIN_SECRET', le: '2026-11-29T10:00:00.000Z' };

describe('doitProvisionner : créé par un admin = max, sauf batterie et refus explicite', () => {
  it('compte réel : oui ; refus explicite : non', () => {
    expect(doitProvisionner('client@exemple.fr')).toBe(true);
    expect(doitProvisionner('client@exemple.fr', false)).toBe(false);
  });
  it('compte de batterie : freemium, sauf demande explicite', () => {
    expect(doitProvisionner('e2e-sso-x1@veridian.site')).toBe(false);
    expect(doitProvisionner('e2e-sso-x1@veridian.site', true)).toBe(true);
  });
});

describe('origineDe : le CLI se reconnaît à son User-Agent, le reste est « admin »', () => {
  it('CLI, navigateur, rien', () => {
    expect(origineDe(new Headers({ 'user-agent': 'Veridian-Hub-CLI/1.0' }))).toBe('cli');
    expect(origineDe(new Headers({ 'user-agent': 'Mozilla/5.0' }))).toBe('admin');
    expect(origineDe(new Headers())).toBe('admin');
  });
});

describe('la marque et sa projection', () => {
  it('projection : enterprise partout, entreprise chez Academy, toujours dans la grille de l\'app', () => {
    expect(PROJECTION_PROVISIONNE_MAX).toEqual({ notifuse: 'enterprise', prospection: 'enterprise', analytics: 'enterprise', crm: 'enterprise', academy: 'entreprise', builder: 'enterprise' });
    expect(isAppPlan('analytics', PROJECTION_PROVISIONNE_MAX.analytics)).toBe(true);
    expect(isAppPlan('crm', PROJECTION_PROVISIONNE_MAX.crm)).toBe(true);
    expect(isAppPlan('academy', PROJECTION_PROVISIONNE_MAX.academy)).toBe(true);
  });
  it('clesDeMarque : plan_offert, origine, Notifuse en enterprise marqué provisionne_max ; jamais internal', () => {
    const k = clesDeMarque(MARQUE);
    expect(k).toMatchObject({ plan_offert: 'provisionne_max', provisionne: MARQUE, notifuse_plan: 'enterprise', notifuse_plan_source: 'provisionne_max' });
    expect(JSON.stringify(k)).not.toContain('internal');
    expect(estProvisionneMax(k)).toBe(true);
    expect(marqueProvision(k)).toEqual(MARQUE);
  });
  it('estProvisionneMax : seulement la marque exacte', () => {
    expect([estProvisionneMax({ plan_offert: 'internal' }), estProvisionneMax({}), estProvisionneMax(null), estProvisionneMax('provisionne_max')]).toEqual([false, false, false, false]);
  });
});

describe('choix du plan à la naissance d\'un espace', () => {
  it('compte provisionné : son plan offert, grant_manual, pour chaque app', () => {
    const meta = clesDeMarque(MARQUE);
    expect(choisirPlanInitial(meta, 'crm')).toEqual({ plan: 'enterprise', planSource: 'grant_manual' });
    expect(choisirPlanInitial(meta, 'analytics')).toEqual({ plan: 'enterprise', planSource: 'grant_manual' });
    expect(choisirPlanInitial(meta, 'academy')).toEqual({ plan: 'entreprise', planSource: 'grant_manual' });
  });
  it('curieux : rien poussé ; son free noté en `freemium` n\'est jamais repoussé ni offert', () => {
    expect(choisirPlanInitial({}, 'crm')).toBeNull();
    const note = clesPlanFreemium('analytics', 'hub', new Date('2026-11-29T00:00:00Z'));
    expect(note).toEqual({ analytics_plan: 'free', analytics_plan_source: 'freemium', analytics_plan_set_at: '2026-11-29T00:00:00.000Z', analytics_plan_set_by: 'hub' });
    expect(choisirPlanInitial(note, 'analytics')).toBeNull();
    expect(estPlanOffert(note, 'analytics')).toBe(false);
  });
  it('estPlanOffert : la marque immunise même sans plan d\'app posé ; internal inchangé ; un free grant_manual non', () => {
    expect(estPlanOffert(clesDeMarque(MARQUE), 'crm')).toBe(true);
    expect(estPlanOffert({ academy_plan: 'internal', academy_plan_source: 'grant_manual' }, 'academy')).toBe(true);
    expect(estPlanOffert({ crm_plan: 'free', crm_plan_source: 'grant_manual' }, 'crm')).toBe(false);
  });
});
