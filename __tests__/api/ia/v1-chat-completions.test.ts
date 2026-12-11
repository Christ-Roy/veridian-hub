/**
 * POST /api/ia/v1/chat/completions (fournisseur « Veridian » du chat natif de Twenty) : chaque garde refuse avant tout
 * appel au moteur ; la clé API est relayée telle quelle ; l'abonnement refuse toute écriture (lecture seule).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  qui: vi.fn(),
  user: vi.fn(),
  espace: vi.fn(),
  active: vi.fn(),
  moteur: vi.fn(),
  cle: vi.fn(),
  session: vi.fn(),
  ouvert: vi.fn(),
  fournisseur: vi.fn(),
  modeles: vi.fn(),
  alerte: vi.fn(async () => true),
  atelier: vi.fn(),
  audit: vi.fn(async () => undefined),
  minute: { enforce: vi.fn(() => ({ ok: true })) },
  jour: { enforce: vi.fn(() => ({ ok: true })) },
}));

vi.mock('@/lib/ia/fournisseur', async (orig) => ({
  ...(await orig<typeof import('@/lib/ia/fournisseur')>()),
  verifierAppel: (...a: unknown[]) => m.qui(...a),
  appelerFournisseur: (...a: unknown[]) => m.fournisseur(...a),
}));
vi.mock('@/lib/ia/alerte-atelier', () => ({ signalerAtelierInjoignable: (...a: unknown[]) => m.alerte(...a) }));
// La règle de l'abonnement reste la vraie (elle est éprouvée ici) ; seule la résolution vers le fournisseur est simulée.
vi.mock('@/lib/ia/modeles', async (importOriginal) => ({
  modeleAccepteParAbonnement: (await importOriginal<typeof import('@/lib/ia/modeles')>()).modeleAccepteParAbonnement,
  resoudreModele: (...a: unknown[]) => m.modeles(...a),
}));
vi.mock('@/lib/ia/contexte', () => ({ espaceDe: (...a: unknown[]) => m.espace(...a), parMinute: m.minute, parJour: m.jour }));
vi.mock('@/lib/ia/branchements', () => ({
  estActive: (...a: unknown[]) => m.active(...a),
  moteurActif: (...a: unknown[]) => m.moteur(...a),
  cleEnClair: (...a: unknown[]) => m.cle(...a),
  sessionDerivee: (...a: unknown[]) => m.session(...a),
}));
vi.mock('@/lib/ia/atelier', () => ({ atelierOuvertPourTenant: (...a: unknown[]) => m.ouvert(...a), appelerAtelier: (...a: unknown[]) => m.atelier(...a) }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: (...a: unknown[]) => m.audit(...a) }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findFirst: (...a: unknown[]) => m.user(...a) } } }));

import { POST } from '@/app/api/ia/v1/chat/completions/route';

const WS = '38627be0-428f-4924-aa67-4a35884ba7b4';
const req = (corps: unknown = { model: 'veridian-auto', stream: true, messages: [{ role: 'user', content: 'combien de sociétés ?' }] }) =>
  new Request('https://app.veridian.site/api/ia/v1/chat/completions', { method: 'POST', body: JSON.stringify(corps) });

beforeEach(() => {
  vi.clearAllMocks();
  m.qui.mockResolvedValue({ app: 'crm', workspaceId: WS, hubUserId: 'robert', fil: 'f1', initiative: 'utilisateur' });
  m.user.mockResolvedValue({ email: 'r@veridian.site', emailVerified: new Date() });
  m.espace.mockResolvedValue({ id: 't1', slug: 'r', workspaceId: WS });
  m.active.mockResolvedValue(true);
  m.moteur.mockResolvedValue('cle-api');
  m.cle.mockResolvedValue({ fournisseur: 'anthropic', modele: 'claude-sonnet-5-5', cle: 'sk-ant-x' });
  m.session.mockResolvedValue({ id: '00000000-0000-5000-8000-000000000001', creee: true });
  m.ouvert.mockResolvedValue(true);
  m.minute.enforce.mockReturnValue({ ok: true });
  m.modeles.mockImplementation(async (d: unknown, b: { modele: string }) => ({ modele: d === 'veridian-auto' || !d ? b.modele : String(d) }));
  m.fournisseur.mockResolvedValue(new Response('data: {"choices":[{"delta":{"content":"12"}}]}\n\ndata: [DONE]\n\n'));
});

const refuse = async (statut: number, code: string) => {
  const r = await POST(req());
  expect(r.status).toBe(statut);
  expect((await r.json()).error.code).toBe(code);
  expect(m.fournisseur).not.toHaveBeenCalled();
  expect(m.atelier).not.toHaveBeenCalled();
};

describe('gardes, dans l\'ordre, avant tout moteur', () => {
  it('appelant refusé : 401', async () => {
    m.qui.mockResolvedValue({ refus: 'identite_invalide' });
    await refuse(401, 'identite_invalide');
  });
  it('compte sans adresse prouvée : 403', async () => {
    m.user.mockResolvedValue({ email: 'r@x', emailVerified: null });
    await refuse(403, 'adresse_non_prouvee');
  });
  it('workspace qui n\'est pas à ce membre : 403', async () => {
    m.espace.mockResolvedValue(null);
    await refuse(403, 'espace_etranger');
  });
  it('retrait volontaire : 403', async () => {
    m.active.mockResolvedValue(false);
    await refuse(403, 'chat_desactive');
  });
  it('plafond : 429', async () => {
    m.minute.enforce.mockReturnValue({ ok: false } as never);
    await refuse(429, 'plafond_minute');
  });
  it('aucune IA branchée : 403, jamais 409 que le SDK de Twenty rejoue trois fois', async () => {
    m.moteur.mockResolvedValue(null);
    await refuse(403, 'pas_de_branchement');
  });
  it('abonnement, appel automatique ou sans initiative : 403 initiative_utilisateur_requise, ni atelier ni fournisseur (Robert, 29/11)', async () => {
    m.moteur.mockResolvedValue('claude-code-abonnement');
    for (const initiative of ['automatique', null]) {
      m.qui.mockResolvedValue({ app: 'crm', workspaceId: WS, hubUserId: 'robert', fil: 'f1', initiative });
      await refuse(403, 'initiative_utilisateur_requise');
    }
    expect(m.atelier).not.toHaveBeenCalled();
  });
  it('clé API : un appel automatique reste servi (la garde ne vise que l\'abonnement)', async () => {
    m.qui.mockResolvedValue({ app: 'crm', workspaceId: WS, hubUserId: 'robert', fil: 'f1', initiative: 'automatique' });
    const r = await POST(req());
    expect(r.status).not.toBe(403);
  });
  it('abonnement dans un espace non ouvert : 403', async () => {
    m.moteur.mockResolvedValue('claude-code-abonnement');
    m.ouvert.mockResolvedValue(false);
    await refuse(403, 'abonnement_ferme');
  });
  it('fil d\'un autre triplet (menace 7) : 403', async () => {
    m.session.mockResolvedValue(null);
    await refuse(403, 'session_etrangere');
  });
});

describe('moteurs', () => {
  it('clé API : le flux du fournisseur revient tel quel, en SSE, et l\'appel porte les outils de Twenty', async () => {
    const corps = { model: 'veridian-auto', stream: true, messages: [{ role: 'user', content: 'x' }], tools: [{ type: 'function', function: { name: 'find_companies' } }] };
    const r = await POST(req(corps));
    expect(r.headers.get('content-type')).toBe('text/event-stream');
    expect(await r.text()).toContain('"content":"12"');
    expect(m.fournisseur.mock.calls[0][1]).toMatchObject({ tools: corps.tools });
  });

  it('abonnement : texte de l\'atelier en SSE ; une écriture demandée est refusée et dite', async () => {
    m.moteur.mockResolvedValue('claude-code-abonnement');
    const evts = [{ type: 'texte', delta: 'Vous avez 12 sociétés.' }, { type: 'approbation', id: 'a1', outil: 'x', arguments: {} }, { type: 'fin', jetons: 9 }];
    m.atelier.mockImplementation(async (chemin: string) =>
      chemin === '/tour' ? new Response(evts.map((e) => JSON.stringify(e)).join('\n') + '\n') : new Response('{}'),
    );
    const texte = await (await POST(req())).text();
    expect(texte).toContain('Vous avez 12 sociétés.');
    expect(texte).toContain('lecture seule');
    expect(texte.trim().endsWith('data: [DONE]')).toBe(true);
    expect(m.atelier).toHaveBeenCalledWith('/approbation', { hubUserId: 'robert', id: 'a1', ok: false }, { tenantId: 't1' });
  });

  it("abonnement sans `stream: true` : un chat.completion JSON, pas du SSE (generate-text de Twenty, 29/11)", async () => {
    m.moteur.mockResolvedValue('claude-code-abonnement');
    const evts = [{ type: 'texte', delta: 'Vous avez ' }, { type: 'texte', delta: '12 sociétés.' }, { type: 'fin', jetons: 9 }];
    m.atelier.mockImplementation(async (chemin: string) =>
      chemin === '/tour' ? new Response(evts.map((e) => JSON.stringify(e)).join('\n') + '\n') : new Response('{}'),
    );
    const r = await POST(req({ model: 'veridian-auto', messages: [{ role: 'user', content: 'combien de sociétés ?' }] }));
    expect(r.headers.get('content-type') ?? '').toContain('application/json');
    const j = await r.json();
    expect(j.object).toBe('chat.completion');
    expect(j.choices[0].message).toEqual({ role: 'assistant', content: 'Vous avez 12 sociétés.' });
    expect(j.choices[0].finish_reason).toBe('stop');
    expect(j.usage.completion_tokens).toBe(9);
  });

  it("abonnement : un modèle non Claude (gpt) est refusé en 400, jamais servi par Claude en silence", async () => {
    m.moteur.mockResolvedValue('claude-code-abonnement');
    const r = await POST(req({ model: 'gpt', stream: false, messages: [{ role: 'user', content: 'combien de sociétés ?' }] }));
    expect(r.status).toBe(400);
    expect((await r.json()).error.code).toBe('modele_hors_branchement');
    expect(m.atelier).not.toHaveBeenCalled();
  });

  it("abonnement : un alias Claude (claude-sonnet) passe à l'atelier", async () => {
    m.moteur.mockResolvedValue('claude-code-abonnement');
    m.atelier.mockImplementation(async (chemin: string) =>
      chemin === '/tour' ? new Response(JSON.stringify({ type: 'texte', delta: 'ok' }) + '\n' + JSON.stringify({ type: 'fin', jetons: 1 }) + '\n') : new Response('{}'),
    );
    const r = await POST(req({ model: 'claude-sonnet', stream: false, messages: [{ role: 'user', content: 'combien de sociétés ?' }] }));
    expect(r.status).toBe(200);
    expect((await r.json()).choices[0].message.content).toBe('ok');
  });

  describe('atelier injoignable : jamais de panne sèche', () => {
    beforeEach(() => m.moteur.mockResolvedValue('claude-code-abonnement'));

    it('clé branchée : bascule sur cle-api, même flux, audit bascule', async () => {
      m.atelier.mockRejectedValue(new Error('atelier_non_configure'));
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const r = await POST(req());
      expect(await r.text()).toContain('"content":"12"');
      expect(m.fournisseur).toHaveBeenCalledTimes(1);
      await new Promise((ok) => setTimeout(ok, 0));
      expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ payload: expect.objectContaining({ bascule: 'atelier_injoignable', moteur: 'cle-api' }) }));
      expect(m.alerte).toHaveBeenCalledWith('t1', 'atelier_non_configure');
      expect(JSON.stringify(m.alerte.mock.calls)).not.toContain('sk-ant-x');
      expect(JSON.stringify(m.alerte.mock.calls)).not.toContain('combien');
      log.mockRestore();
    });
    it("atelier non-OK (502) : même bascule", async () => {
      m.atelier.mockResolvedValue(new Response('boom', { status: 502 }));
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await (await POST(req())).text();
      expect(m.fournisseur).toHaveBeenCalledTimes(1);
      expect(m.alerte).toHaveBeenCalledWith('t1', 'statut_502');
      log.mockRestore();
    });
    it("sans clé : un message qui dit quoi faire, avec le lien Mon IA, pas « incident de notre côté »", async () => {
      m.atelier.mockRejectedValue(new Error('atelier_non_configure'));
      m.cle.mockResolvedValue(null);
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const t = await (await POST(req())).text();
      expect(t).toContain('/dashboard/ia');
      expect(t).toContain('Branchez votre IA');
      expect(t).not.toContain('incident de notre côté');
      expect(m.fournisseur).not.toHaveBeenCalled();
      log.mockRestore();
    });
  });

  it('atelier : espace_plein dit en clair, sans bascule vers la clé', async () => {
    m.moteur.mockResolvedValue('claude-code-abonnement');
    const evts = [{ type: 'erreur', code: 'espace_plein', utilise_mo: 210, quota_mo: 200 }, { type: 'fin', etat: 'espace_plein' }];
    m.atelier.mockResolvedValue(new Response(evts.map((e) => JSON.stringify(e)).join('\n') + '\n'));
    const t = await (await POST(req())).text();
    expect(t).toContain('210 Mo sur');
    expect(m.fournisseur).not.toHaveBeenCalled();
  });

  describe('modèle demandé (BYO key)', () => {
    it('modèle du bon fournisseur : relayé tel quel', async () => {
      await (await POST(req({ model: 'claude-opus-4-5', stream: true, messages: [{ role: 'user', content: 'x' }] }))).text();
      expect(m.fournisseur.mock.calls[0][0]).toMatchObject({ modele: 'claude-opus-4-5' });
    });
    it('veridian-auto : modèle du branchement', async () => {
      await (await POST(req())).text();
      expect(m.fournisseur.mock.calls[0][0]).toMatchObject({ modele: 'claude-sonnet-5-5' });
    });
    it("modèle d'un autre fournisseur : 400 modele_hors_branchement, aucun appel", async () => {
      m.modeles.mockResolvedValue({ refus: 'modele_hors_branchement', message: "Votre IA branchée est Anthropic, ce modèle n'y est pas." });
      const r = await POST(req({ model: 'gpt-5.1', messages: [{ role: 'user', content: 'x' }] }));
      expect(r.status).toBe(400);
      expect((await r.json()).error.code).toBe('modele_hors_branchement');
      expect(m.fournisseur).not.toHaveBeenCalled();
    });
  });
});

describe('Veridian Builder : même relais, sous son émetteur', () => {
  const builder = () => m.qui.mockResolvedValue({ app: 'builder', workspaceId: WS, hubUserId: 'robert', fil: 'f1' });

  it('l\'espace, le triplet et l\'audit sont ceux de builder, jamais du CRM', async () => {
    builder();
    await (await POST(req())).text();
    expect(m.espace).toHaveBeenCalledWith('robert', null, expect.anything(), { app: 'builder', workspaceId: WS });
    expect(m.active).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ app: 'builder', tenantId: 't1' }));
    expect(m.audit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ payload: expect.objectContaining({ app: 'builder' }) }));
  });

  it('clé API : relais normal, le fournisseur est appelé', async () => {
    builder();
    const r = await POST(req());
    expect(r.status).toBe(200);
    await r.text();
    expect(m.fournisseur).toHaveBeenCalledTimes(1);
  });

  it('abonnement Claude, à l\'initiative de l\'utilisateur (Robert, 30/11 : « laisse moi utiliser mon abonnement claude ») : servi par l\'atelier, sous l\'app builder ; tools, tool_choice et système d\'Onlook ignorés, jamais refusés', async () => {
    m.qui.mockResolvedValue({ app: 'builder', workspaceId: WS, hubUserId: 'robert', fil: 'f1', initiative: 'utilisateur' });
    m.moteur.mockResolvedValue('claude-code-abonnement');
    m.atelier.mockResolvedValue(new Response('data: {"type":"fin"}\n'));
    const corps = { model: 'veridian-auto', stream: true, tools: [{ type: 'function', function: { name: 'write_file', parameters: {} } }], tool_choice: 'auto', messages: [{ role: 'system', content: 'x'.repeat(20_000) }, { role: 'user', content: 'Bonjour' }] };
    const r = await POST(req(corps));
    expect(r.status).toBe(200);
    expect(m.espace).toHaveBeenCalledWith('robert', null, expect.anything(), { app: 'builder', workspaceId: WS });
    expect(m.atelier).toHaveBeenCalledWith('/tour', expect.objectContaining({ message: 'Bonjour' }), expect.anything());
    expect(m.fournisseur).not.toHaveBeenCalled();
  });

  it('abonnement Claude depuis Builder sans initiative de l\'utilisateur : 403 initiative_utilisateur_requise, jamais en automatique', async () => {
    builder();
    m.moteur.mockResolvedValue('claude-code-abonnement');
    const r = await POST(req());
    expect([r.status, (await r.json()).error.code]).toEqual([403, 'initiative_utilisateur_requise']);
    expect(m.atelier).not.toHaveBeenCalled();
  });

  it('CRM inchangé : son abonnement reste servi par l\'atelier, sous l\'app crm', async () => {
    m.moteur.mockResolvedValue('claude-code-abonnement');
    m.atelier.mockResolvedValue(new Response('data: {"type":"fin"}\n'));
    const r = await POST(req());
    expect(r.status).toBe(200);
    expect(m.espace).toHaveBeenCalledWith('robert', null, expect.anything(), { app: 'crm', workspaceId: WS });
    expect(m.atelier).toHaveBeenCalled();
  });
});

describe('outils et contexte de l\'app dans l\'abonnement (Builder, 30/11)', () => {
  const SYSTEME = 'Tu es Builder : tu construis des pages.';
  const OUTIL = { type: 'function', function: { name: 'create_page', description: 'Crée une page', parameters: { type: 'object', properties: { titre: { type: 'string' } }, required: ['titre'] } } };
  const nd = (...evts: object[]) => new Response(evts.map((e) => JSON.stringify(e)).join('\n') + '\n');
  const abo = () => {
    m.qui.mockResolvedValue({ app: 'builder', workspaceId: WS, hubUserId: 'robert', fil: 'f1', initiative: 'utilisateur' });
    m.moteur.mockResolvedValue('claude-code-abonnement');
  };
  const demande = { model: 'veridian-auto', stream: false, tools: [OUTIL], messages: [{ role: 'system', content: SYSTEME }, { role: 'user', content: 'Crée une page d\'accueil' }] };

  beforeEach(() => abo());

  it('les outils de l\'app et le contexte partent à l\'atelier, avec la question', async () => {
    m.atelier.mockResolvedValue(nd({ type: 'fin', jetons: 1 }));
    await (await POST(req(demande))).text();
    expect(m.atelier).toHaveBeenCalledWith(
      '/tour',
      expect.objectContaining({
        message: 'Crée une page d\'accueil',
        outils: [{ nom: 'create_page', description: 'Crée une page', parametres: OUTIL.function.parameters }],
        contexte: expect.stringContaining(SYSTEME),
      }),
      expect.anything(),
    );
  });

  it('bornes : 64 outils au plus, un nom sans caractères sûrs écarté', async () => {
    m.atelier.mockResolvedValue(nd({ type: 'fin', jetons: 1 }));
    const trop = Array.from({ length: 70 }, (_, i) => ({ type: 'function', function: { name: `outil_${i}`, parameters: {} } }));
    await (await POST(req({ ...demande, tools: [{ type: 'function', function: { name: 'mauvais nom!' } }, ...trop] }))).text();
    const corps = m.atelier.mock.calls[0][1] as { outils: { nom: string }[] };
    expect(corps.outils).toHaveLength(64);
    expect(corps.outils.some((o) => o.nom === 'mauvais nom!')).toBe(false);
  });

  it('un outil de l\'app demandé : tool_calls en JSON, finish_reason tool_calls, le tour reste en attente', async () => {
    m.atelier.mockResolvedValue(
      nd({ type: 'texte', delta: 'Je crée la page.' }, { type: 'outil_app', id: 'call_1', nom: 'create_page', arguments: { titre: 'Accueil' } }, { type: 'attente', ids: ['call_1'] }),
    );
    const j = await (await POST(req(demande))).json();
    expect(j.choices[0].finish_reason).toBe('tool_calls');
    expect(j.choices[0].message.content).toBe('Je crée la page.');
    expect(j.choices[0].message.tool_calls).toEqual([{ id: 'call_1', type: 'function', function: { name: 'create_page', arguments: '{"titre":"Accueil"}' } }]);
    expect(m.fournisseur).not.toHaveBeenCalled();
  });

  it('le même appel en flux SSE : tool_calls dans un morceau, puis finish_reason tool_calls et [DONE]', async () => {
    m.atelier.mockResolvedValue(nd({ type: 'outil_app', id: 'call_1', nom: 'create_page', arguments: { titre: 'Accueil' } }, { type: 'attente', ids: ['call_1'] }));
    const t = await (await POST(req({ ...demande, stream: true }))).text();
    expect(t).toContain('"tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"create_page","arguments":"{\\"titre\\":\\"Accueil\\"}"}}]');
    expect(t).toContain('"finish_reason":"tool_calls"');
    expect(t.trim().endsWith('data: [DONE]')).toBe(true);
  });

  it('reprise : les messages role tool partent à l\'atelier (/tour/resultat), puis la suite du tour (/tour/suite)', async () => {
    m.atelier.mockImplementation(async (chemin: string) => {
      if (chemin === '/tour/resultat') return new Response('{"ok":true,"recus":1}');
      if (chemin === '/tour/suite') return nd({ type: 'texte', delta: 'La page Accueil est créée.' }, { type: 'fin', jetons: 3 });
      return new Response('{}');
    });
    const reprise = {
      model: 'veridian-auto',
      stream: false,
      tools: [OUTIL],
      messages: [
        { role: 'user', content: 'Crée une page d\'accueil' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'create_page', arguments: '{"titre":"Accueil"}' } }] },
        { role: 'tool', tool_call_id: 'call_1', content: 'Page créée' },
      ],
    };
    const j = await (await POST(req(reprise))).json();
    expect(m.atelier.mock.calls.map((c) => c[0])).toEqual(['/tour/resultat', '/tour/suite']);
    expect(m.atelier.mock.calls[0][1]).toMatchObject({ hubUserId: 'robert', sessionId: expect.any(String), resultats: [{ id: 'call_1', texte: 'Page créée' }] });
    expect(m.atelier).not.toHaveBeenCalledWith('/tour', expect.anything(), expect.anything());
    expect(j.choices[0].message.content).toBe('La page Accueil est créée.');
    expect(j.choices[0].finish_reason).toBe('stop');
  });

  it('reprise refusée par l\'atelier (tour inconnu) : pas d\'alerte d\'atelier injoignable, la clé prend le relais', async () => {
    m.atelier.mockResolvedValue(new Response('{"error":"tour_inconnu"}', { status: 404 }));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reprise = { model: 'veridian-auto', stream: true, messages: [{ role: 'user', content: 'x' }, { role: 'assistant', tool_calls: [{ id: 'c', type: 'function', function: { name: 'n', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'c', content: 'ok' }] };
    await (await POST(req(reprise))).text();
    expect(m.alerte).not.toHaveBeenCalled();
    expect(m.fournisseur).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });

  it('sans initiative de l\'utilisateur, la reprise aussi est refusée : 403, rien ne part à l\'atelier', async () => {
    m.qui.mockResolvedValue({ app: 'builder', workspaceId: WS, hubUserId: 'robert', fil: 'f1', initiative: 'automatique' });
    const reprise = { model: 'veridian-auto', messages: [{ role: 'user', content: 'x' }, { role: 'tool', tool_call_id: 'c', content: 'ok' }], tools: [OUTIL] };
    const r = await POST(req(reprise));
    expect([r.status, (await r.json()).error.code]).toEqual([403, 'initiative_utilisateur_requise']);
    expect(m.atelier).not.toHaveBeenCalled();
  });
});
