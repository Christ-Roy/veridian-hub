// @vitest-environment node
/** Option A : le CRM coché pour une organisation s'ouvre à ses membres vivants, et se referme de lui-même. */
import { beforeEach, describe, expect, it } from 'vitest';

import { getEnabledGatedApps } from '@/lib/tenant-apps';
import { appsParOrganisation } from '@/lib/tenant-apps/organisation';

import { base, table } from '../delegation/fausse';

let db: any;
beforeEach(() => {
  db = { ...base(), organisation: table(), tenantApp: { findMany: async () => [] } };
  db.tenant.lignes.push({ id: 'T', userId: 'prop', status: 'active', deletedAt: null }, { id: 'V', userId: 'autre', status: 'active', deletedAt: null });
  db.organisation.lignes.push({ tenantId: 'T', modules: ['crm', 'prospection', 'academy', 'notifuse'] }, { tenantId: 'V', modules: ['crm'] });
  db.tenantMember.lignes.push({ tenantId: 'T', userId: 'm', role: 'member', deletedAt: null });
});
const de = async (u: string, t?: string) => Array.from(await appsParOrganisation(db, u, t));

describe('appsParOrganisation', () => {
  it('membre vivant et propriétaire : le CRM, et lui seul (Academy garde sa réserve) ; un étranger : rien', async () => {
    expect([await de('m'), await de('prop'), await de('etranger')]).toEqual([['twenty'], ['twenty'], []]);
  });
  it.each<[string, () => void]>([
    ['retiré', () => { db.tenantMember.lignes[0].deletedAt = new Date(); }],
    ['organisation suspendue', () => { db.tenant.lignes[0].status = 'suspended'; }],
    ['organisation supprimée', () => { db.tenant.lignes[0].deletedAt = new Date(); }],
    ['case décochée', () => { db.organisation.lignes[0].modules = ['prospection']; }],
    ['organisation jamais réglée', () => { db.organisation.lignes.length = 0; }],
    ['base illisible', () => { db.organisation.findMany = async () => { throw new Error('x'); }; }],
  ])('%s : refermé', async (_n, casser) => {
    casser();
    expect(await de('m')).toEqual([]);
  });
  it('par UNE organisation : celle de la poignée, pas une autre où elle est membre', async () => {
    expect([await de('m', 'T'), await de('m', 'V')]).toEqual([['twenty'], []]);
  });
  it('les tuiles le lisent : l\'organisation rouvre le CRM qu\'un compte a coupé pour lui, sans rouvrir Academy ni Analytics', async () => {
    // Depuis le 29/11 (VER-279) tout est ouvert par défaut : on coupe tout pour lire la seule part de l'organisation.
    db.tenantApp = { findMany: async () => ['twenty', 'analytics', 'academy', 'builder', 'cms'].map((appKey) => ({ appKey, enabled: false })) };
    expect(Array.from(await getEnabledGatedApps(db, 'm'))).toEqual(['twenty']);
    expect(Array.from(await getEnabledGatedApps(db, 'etranger'))).toEqual([]);
  });
});
