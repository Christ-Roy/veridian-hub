/** Les modèles de chat proposés pour une clé : familles de chat seulement, le modèle branché toujours présent. */
import { describe, it, expect, vi, afterEach } from 'vitest';

import { modelesChat } from '@/lib/ia/modeles-chat';

afterEach(() => vi.unstubAllGlobals());

function listeFournisseur(ids: string[]) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: ids.map((id) => ({ id })) }), { status: 200 })));
}

describe('modelesChat', () => {
  it('ne garde que les modèles de chat Anthropic et met le branché en tête', async () => {
    listeFournisseur(['claude-sonnet-5-5', 'claude-opus-5', 'claude-haiku-5', 'text-embedding-3', 'gpt-5']);
    const m = await modelesChat('anthropic', 'cle-test-anthropic-1', 'claude-sonnet-5-5');
    expect(m[0]).toBe('claude-sonnet-5-5');
    expect(m).toEqual(expect.arrayContaining(['claude-opus-5', 'claude-haiku-5']));
    expect(m).not.toContain('text-embedding-3');
    expect(m).not.toContain('gpt-5');
  });

  it('exclut les variantes hors chat (audio, image, embeddings) côté OpenAI', async () => {
    listeFournisseur(['gpt-5.1', 'gpt-realtime-1', 'gpt-image-1', 'text-embedding-3-large', 'gpt-5.1-codex']);
    const m = await modelesChat('openai', 'cle-test-openai-2', 'gpt-5.1');
    expect(m).toEqual(['gpt-5.1']);
  });

  it('sans liste du fournisseur, rend seulement le modèle branché', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('refus', { status: 401 })));
    expect(await modelesChat('anthropic', 'cle-test-anthropic-3', 'claude-sonnet-5-5')).toEqual(['claude-sonnet-5-5']);
  });

  it('OpenRouter n a pas de sélecteur', async () => {
    expect(await modelesChat('openrouter', 'cle-test-or-4', 'anthropic/claude-sonnet-5.5')).toEqual(['anthropic/claude-sonnet-5.5']);
  });
});
