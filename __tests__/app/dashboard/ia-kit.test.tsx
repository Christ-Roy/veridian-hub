// @vitest-environment happy-dom
/** Onglet « Kit agent » de /dashboard/ia (VER-285) : phrase exacte à coller, copie, lien vers /llms.txt, troisième onglet. */
import { cleanup, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import { ongletDepuisUrl } from '@/app/dashboard/ia/onglets';
import { OngletsIa } from '@/app/dashboard/ia/OngletsIa';
import { PANNEAU_KIT_PHRASE, PanneauKit } from '@/app/dashboard/ia/PanneauKit';

afterEach(() => cleanup());

describe('onglet Kit agent', () => {
  it('?onglet=kit ouvre le kit', () => {
    expect(ongletDepuisUrl('kit')).toBe('kit');
  });

  it('la troisième tabulation s\'appelle « Kit agent » et ouvre son panneau', () => {
    const h = renderToStaticMarkup(
      <OngletsIa ongletInitial="kit" mcp={<p>PANNEAU_MCP</p>} cli={<p>PANNEAU_CLI</p>} kit={<p>PANNEAU_KIT</p>} />,
    );
    expect(h).toMatch(/role="tab"[^>]*>Kit agent</);
    expect(h).toMatch(/id="onglet-kit"[^>]*aria-selected="true"/);
    expect(h).not.toMatch(/id="panneau-kit"[^>]*hidden=""/);
    expect(h).toMatch(/id="panneau-mcp"[^>]*hidden=""/);
  });
});

describe('PanneauKit', () => {
  it('affiche la phrase exacte à coller, une seule ligne', () => {
    render(<PanneauKit />);
    expect(PANNEAU_KIT_PHRASE).toBe('Installe le kit Veridian : lis https://app.veridian.site/llms.txt');
    expect(screen.getByText(PANNEAU_KIT_PHRASE)).toBeTruthy();
  });

  it('propose un bouton Copier qui vise la phrase', () => {
    render(<PanneauKit />);
    expect(screen.getByRole('button', { name: /copier/i })).toBeTruthy();
  });

  it('dit en une ligne ce que fait le kit et renvoie à /llms.txt', () => {
    render(<PanneauKit />);
    const lien = screen.getByRole('link', { name: /llms\.txt/ });
    expect(lien.getAttribute('href')).toBe('https://app.veridian.site/llms.txt');
    expect(screen.getByText(/Il installe la commande veridian, la connecte à votre compte/)).toBeTruthy();
  });

  it('ne contient aucun tiret cadratin entouré d\'espaces', () => {
    const h = renderToStaticMarkup(<PanneauKit />);
    expect(h).not.toMatch(/ — /);
  });
});
