/** Le moteur abonnement rend les appels d'outils comme parties UI (outil, résultat, autorisation liée à l'appel). */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ prisma: {} }));
vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: vi.fn(async () => undefined) }));
vi.mock('@/lib/ia/fils', () => ({ ecrireFil: vi.fn(async () => true) }));
const appel = vi.hoisted(() => ({ lignes: [] as unknown[] }));
vi.mock('@/lib/ia/atelier', () => ({
  appelerAtelier: vi.fn(async () => {
    const texte = appel.lignes.map((l) => JSON.stringify(l) + '\n').join('');
    return { ok: true, body: new Response(texte).body };
  }),
}));

import { tourAbonnement } from '@/lib/ia/chat-abonnement';

async function parties(lignes: unknown[]) {
  appel.lignes = lignes;
  const res = tourAbonnement({
    app: 'analytics',
    email: 'client@example.test',
    hubUserId: '00000000-0000-4000-8000-000000000001',
    tenantId: '00000000-0000-4000-8000-000000000002',
    sessionId: 'sess-1',
    nouvelle: true,
    messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'Combien de sociétés à Lyon ?' }] }],
  } as never);
  const corps = await res.text();
  return corps
    .split('\n')
    .filter((l) => l.startsWith('data: ') && l !== 'data: [DONE]')
    .map((l) => JSON.parse(l.slice(6)) as { type: string; [k: string]: unknown });
}

describe('tourAbonnement : appels d outils', () => {
  it("un appel passe en outil dynamique, puis son résultat le termine", async () => {
    const c = await parties([
      { type: 'outil', id: 'tc1', nom: 'crm.societe.lister', arguments: { ville: 'Lyon' } },
      { type: 'outil_resultat', id: 'tc1', texte: '3 sociétés', erreur: false },
      { type: 'texte', delta: 'Il y en a trois.' },
      { type: 'fin', etat: 'success', jetons: 42 },
    ]);
    const entree = c.find((x) => x.type === 'tool-input-available');
    expect(entree).toMatchObject({ toolCallId: 'tc1', toolName: 'crm.societe.lister', input: { ville: 'Lyon' }, dynamic: true });
    expect(c.find((x) => x.type === 'tool-output-available')).toMatchObject({ toolCallId: 'tc1', output: '3 sociétés', dynamic: true });
    expect(c.some((x) => x.type === 'text-delta' && x.delta === 'Il y en a trois.')).toBe(true);
  });

  it("un résultat en erreur passe en tool-output-error", async () => {
    const c = await parties([
      { type: 'outil', id: 'tc2', nom: 'crm.note.creer', arguments: {} },
      { type: 'outil_resultat', id: 'tc2', texte: 'espace refusé', erreur: true },
      { type: 'fin', etat: 'success', jetons: 1 },
    ]);
    expect(c.find((x) => x.type === 'tool-output-error')).toMatchObject({ toolCallId: 'tc2', errorText: 'espace refusé' });
  });

  it("une autorisation se lit sur l'appel qu'elle concerne", async () => {
    const c = await parties([
      { type: 'outil', id: 'tc3', nom: 'crm.note.creer', arguments: { titre: 'Relance' } },
      { type: 'approbation', id: 'ap1', outil_id: 'tc3', outil: 'crm.note.creer', arguments: { titre: 'Relance' } },
      { type: 'outil_resultat', id: 'tc3', texte: 'créée', erreur: false },
      { type: 'fin', etat: 'success', jetons: 1 },
    ]);
    expect(c.find((x) => x.type === 'tool-approval-request')).toMatchObject({ approvalId: 'ap1', toolCallId: 'tc3' });
    expect(c.some((x) => x.type === 'data-approbation')).toBe(false);
  });

  it("sans identifiant d'appel (atelier ancien), l'autorisation reste une carte à part", async () => {
    const c = await parties([
      { type: 'approbation', id: 'ap2', outil: 'crm.note.creer', arguments: {} },
      { type: 'fin', etat: 'success', jetons: 1 },
    ]);
    expect(c.some((x) => x.type === 'data-approbation')).toBe(true);
  });

  it("un appel sans résultat est clos à la fin du tour, sans rester « en cours »", async () => {
    const c = await parties([
      { type: 'outil', id: 'tc4', nom: 'chercher_outils', arguments: { besoin: 'factures' } },
      { type: 'fin', etat: 'success', jetons: 1 },
    ]);
    expect(c.find((x) => x.type === 'tool-output-available' && x.toolCallId === 'tc4')).toBeDefined();
  });
});
