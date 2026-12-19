/** POST /api/mail/gmail/envoyer (VER-296) : jeton de service plateforme mail:envoi, MIME vérifié, plafond Gmail, jeton Google au Hub. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  jeton: vi.fn(async (): Promise<unknown> => ({ compteId: 'svc', tenantId: null, scopes: ['mail:envoi'], clientId: 'c', expiresAt: new Date() })),
  envoi: vi.fn(async (): Promise<unknown> => ({ messageId: 'gm-1', sentAt: new Date('2026-12-19T10:00:00Z'), mailAccountIdUsed: 'acc' })),
}));
vi.mock('@/lib/mcp/comptes-service', async (o) => ({ ...(await o<typeof import('@/lib/mcp/comptes-service')>()), verifierJetonService: m.jeton }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findFirst: async () => ({ id: 'u1', email: 'alice@gmail.com' }) } } }));
vi.mock('@/lib/mail/select-account', async (o) => ({ ...(await o<typeof import('@/lib/mail/select-account')>()), selectMailAccount: async () => ({ id: 'acc', mailSendNeedsReauth: false, mailAddress: 'alice@gmail.com' }) }));
vi.mock('@/lib/mail/send-gmail', async (o) => ({ ...(await o<typeof import('@/lib/mail/send-gmail')>()), sendGmailAsUser: m.envoi }));

import { POST } from '@/app/api/mail/gmail/envoyer/route';
import { MailDailyQuotaError } from '@/lib/mail/send-gmail';

const HUB_USER = '11111111-1111-4111-8111-111111111111';
const mime = (from: string) => Buffer.from(`From: ${from}\r\nTo: bob@client.fr\r\nSubject: Campagne\r\n\r\nCorps`).toString('base64');
const req = (corps: unknown, jeton = 'mcps_x') => new Request('https://app.veridian.site/api/mail/gmail/envoyer', { method: 'POST', headers: jeton ? { authorization: `Bearer ${jeton}` } : {}, body: JSON.stringify(corps) });
const corps = (from = 'alice@gmail.com') => ({ hub_user_id: HUB_USER, account_id: 'acc', raw_mime_base64: mime(from), idempotency_key: '22222222-2222-4222-8222-222222222222', app_source: 'notifuse' });

describe('POST /api/mail/gmail/envoyer', () => {
  beforeEach(() => m.envoi.mockClear());
  it('sans jeton, ou un jeton d\'organisation : refusé, rien ne part', async () => {
    expect((await POST(req(corps(), ''))).status).toBe(401);
    m.jeton.mockResolvedValueOnce({ compteId: 'svc', tenantId: 't1', scopes: ['mail:envoi'], clientId: 'c', expiresAt: new Date() });
    expect((await POST(req(corps()))).status).toBe(403);
    expect(m.envoi).not.toHaveBeenCalled();
  });
  it('un autre expéditeur que le Gmail relié : 422, rien ne part', async () => {
    const r = await POST(req(corps('pirate@ailleurs.fr')));
    expect(r.status).toBe(422);
    expect((await r.json()).error).toBe('from_mismatch');
    expect(m.envoi).not.toHaveBeenCalled();
  });
  it('envoie le MIME de l\'app tel quel, journalise destinataire et objet', async () => {
    const r = await POST(req(corps()));
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ message_id: 'gm-1', idempotent_replay: false });
    expect(m.envoi).toHaveBeenCalledWith('u1', expect.objectContaining({ to: 'bob@client.fr', subject: 'Campagne', rawMime: expect.stringContaining('From: alice@gmail.com'), appSource: 'notifuse' }));
  });
  it('le CRM envoie sous son propre nom d\'app (journal fidèle)', async () => {
    const r = await POST(req({ ...corps(), app_source: 'crm' }));
    expect(r.status).toBe(200);
    expect(m.envoi).toHaveBeenCalledWith('u1', expect.objectContaining({ appSource: 'crm' }));
  });

  it('plafond Gmail atteint : 429 qui dit la limite', async () => {
    m.envoi.mockRejectedValueOnce(new MailDailyQuotaError(450, 450));
    const r = await POST(req(corps()));
    expect(r.status).toBe(429);
    expect(await r.json()).toMatchObject({ error: 'quota_gmail_journalier', limite: 450, envoyes: 450 });
  });
});
