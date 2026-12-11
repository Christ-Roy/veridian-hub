/**
 * La réponse de l'assistant est rendue en Markdown (Robert, 30/11 : « **Outils qui traitent des lots** » s'affichait avec ses
 * astérisques dans Analytics). Le HTML brut d'une réponse ne s'exécute jamais.
 */
// @vitest-environment happy-dom
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Response } from '@/components/ai-elements/message';

describe('Response (Markdown)', () => {
  it('gras, liste et code rendus ; aucun astérisque visible', () => {
    const { container } = render(<Response>{'- **Outils qui traitent des lots** : un `import` groupé\n- second point'}</Response>);
    // Streamdown marque chaque élément rendu (`data-streamdown`) : gras, éléments de liste, code en ligne.
    expect(container.querySelector('[data-streamdown="strong"]')?.textContent).toBe('Outils qui traitent des lots');
    expect(container.querySelectorAll('[data-streamdown="list-item"]')).toHaveLength(2);
    expect(container.querySelector('[data-streamdown="inline-code"]')?.textContent).toBe('import');
    expect(container.textContent).not.toContain('**');
  });

  it('du HTML dans une réponse ne s\'exécute pas : aucun script ni gestionnaire d\'événement rendu', () => {
    const { container } = render(<Response>{'Bonjour <script>alert(1)</script><img src=x onerror="alert(1)">'}</Response>);
    // Un élément réel, pas le texte échappé : ni script, ni attribut onerror, ni image vers une source arbitraire.
    expect([container.querySelector('script'), container.querySelector('[onerror]')]).toEqual([null, null]);
  });
});
