/**
 * Contrat (docs/CONTRAT-CLI.md §4 et §6) : un jeton `mcps_` d'une organisation ne lit JAMAIS un espace d'une autre organisation via la
 * porte MCP ; un compte plateforme n'a aucun espace ; un compte de service n'est jamais présenté comme une personne (pas d'email).
 * Comportement réel sur une base en mémoire (même chemin que la route /api/mcp : appelantService puis tousEspaces).
 */
import { randomUUID } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { tousEspaces } from '@/lib/mcp/catalogue';
import { appelantService, creerCompte, echangerClientCredentials, estService, idService } from '@/lib/mcp/comptes-service';

import { fausseBase, type FausseBase } from '../lib/mcp/fausse-base';

const ORG_A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const ORG_B = 'bbbbbbbb-0000-4000-8000-00000000000b';
const HUB_B = '22222222-2222-4222-8222-222222222222';

async function base(): Promise<FausseBase> {
  const db = fausseBase();
  await db.tenant.create({ data: { id: ORG_A, name: 'Org A', slug: 'org-a', status: 'active', userId: randomUUID() } });
  await db.tenant.create({ data: { id: ORG_B, name: 'Org B', slug: 'org-b', status: 'active', userId: HUB_B } });
  await db.mcpApp.create({ data: { appKey: 'notifuse', label: 'Notifuse', mcpUrl: 'https://notifuse.example/mcp', acces: 'tous', enabled: true } });
  return db;
}

async function jetonDe(db: FausseBase, tenantId: string | null) {
  const c = await creerCompte(db as never, { tenantId, nom: 'Synchro', scopes: ['apps:lecture:notifuse'], creePar: 'admin' });
  const j = await echangerClientCredentials(db as never, { client_id: c.client_id, client_secret: c.client_secret });
  return j.access_token;
}

describe('porte MCP : compte de service', () => {
  it('un compte d\'organisation ne voit que son espace, jamais celui d\'une autre organisation', async () => {
    const db = await base();
    const qui = await appelantService(db as never, await jetonDe(db, ORG_A));
    expect(qui).not.toBeNull();
    const { vivants, suspendus, fermes } = await tousEspaces(db as never, qui!.hubUserId, qui!.preuve);
    expect(vivants.map((e) => e.id)).toEqual([ORG_A]);
    expect(vivants.some((e) => e.id === ORG_B)).toBe(false);
    expect(suspendus).toEqual([]);
    expect(fermes).toEqual([]);
  });

  it('un compte plateforme (sans organisation) n\'a aucun espace par défaut', async () => {
    const db = await base();
    const qui = await appelantService(db as never, await jetonDe(db, null));
    const { vivants } = await tousEspaces(db as never, qui!.hubUserId, qui!.preuve);
    expect(vivants).toEqual([]);
  });

  it('jamais présenté comme une personne : sujet service, aucun email, aucun UUID de personne', async () => {
    const db = await base();
    const qui = await appelantService(db as never, await jetonDe(db, ORG_A));
    expect(estService(qui!.hubUserId)).toBe(true);
    expect(qui!.hubUserId.startsWith(idService(''))).toBe(true);
    expect(qui!.email).toBe('');
    expect(qui!.service?.tenantId).toBe(ORG_A);
  });

  it('un jeton `mcps_` révoqué n\'ouvre plus rien à la porte', async () => {
    const db = await base();
    const brut = await jetonDe(db, ORG_A);
    db.oauthServiceAccount.lignes[0].revokedAt = new Date();
    expect(await appelantService(db as never, brut)).toBeNull();
  });
});
