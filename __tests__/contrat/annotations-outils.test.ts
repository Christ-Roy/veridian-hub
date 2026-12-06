/**
 * Garde (06/12, publication de l'app Veridian dans l'annuaire de ChatGPT) : chaque outil de la porte MCP déclare EXPLICITEMENT ses
 * trois indices de sûreté, readOnlyHint, destructiveHint et openWorldHint, chacun à true ou false (règles d'OpenAI, app developer
 * guidelines §6.3). Un indice absent fait refuser l'app à la revue.
 */
import { describe, expect, it } from 'vitest';

import { META_OUTILS, OUTIL_PROGRAMME } from '@/lib/mcp/porte';

describe('annotations de sûreté des outils de la porte', () => {
  it.each([...META_OUTILS, OUTIL_PROGRAMME].map((o) => [o.name, o.annotations] as const))('%s : les trois indices, explicites', (_nom, a) => {
    const indices = a as Record<string, unknown>;
    expect([typeof indices.readOnlyHint, typeof indices.destructiveHint, typeof indices.openWorldHint]).toEqual(['boolean', 'boolean', 'boolean']);
    // Cohérence : un outil en lecture seule n'est jamais destructif.
    if (indices.readOnlyHint === true) expect(indices.destructiveHint).toBe(false);
  });
});
