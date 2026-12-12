// @vitest-environment happy-dom
/** Onglets « MCP » et « CLI » de /dashboard/ia (VER-284) : textes exacts, onglet porté par l'URL, clavier, ARIA. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

import { ongletDepuisUrl } from '@/app/dashboard/ia/onglets';
import { OngletsIa } from '@/app/dashboard/ia/OngletsIa';
import { PanneauCli } from '@/app/dashboard/ia/PanneauCli';
import { PanneauMcp } from '@/app/dashboard/ia/PanneauMcp';
import { COMMANDES_CLI, COMMANDE_INSTALLATION_CLI, CONFIG_CODEX, COMMANDE_CODEX, COMMANDE_CODEX_LOGIN } from '@/app/dashboard/ia/commandes';
import { liensInstallation } from '@/lib/mcp/liens-installation';

const ADRESSE = 'https://app.veridian.site/api/mcp';
const env = { AUTH_URL: 'https://app.veridian.site' } as NodeJS.ProcessEnv;
const LIENS = liensInstallation(env);

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe("onglet choisi par l'URL", () => {
  it('?onglet=cli ouvre le terminal, tout le reste ouvre MCP', () => {
    expect(ongletDepuisUrl('cli')).toBe('cli');
    expect(ongletDepuisUrl(['cli'])).toBe('cli');
    expect(ongletDepuisUrl('mcp')).toBe('mcp');
    expect(ongletDepuisUrl(undefined)).toBe('mcp');
    expect(ongletDepuisUrl('n-importe-quoi')).toBe('mcp');
  });

  it('un lien direct rend le bon onglet actif, l\'autre panneau est masqué', () => {
    const h = renderToStaticMarkup(
      <OngletsIa ongletInitial="cli" mcp={<p>PANNEAU_MCP</p>} cli={<p>PANNEAU_CLI</p>} kit={<p>KIT</p>} />,
    );
    expect(h).toMatch(/id="onglet-cli"[^>]*aria-selected="true"/);
    expect(h).toMatch(/id="onglet-mcp"[^>]*aria-selected="false"/);
    expect(h).toMatch(/id="panneau-mcp"[^>]*hidden=""/);
    expect(h).not.toMatch(/id="panneau-cli"[^>]*hidden=""/);
  });

  it('cliquer sur un onglet écrit ?onglet= dans l\'adresse, sans perdre les autres paramètres', () => {
    window.history.replaceState(null, '', '/dashboard/ia?connecter=claude&app=crm');
    render(<OngletsIa ongletInitial="mcp" mcp={<p>MCP</p>} cli={<p>CLI</p>} kit={<p>KIT</p>} />);
    fireEvent.click(screen.getByRole('tab', { name: 'Terminal (CLI)' }));
    const u = new URL(window.location.href);
    expect(u.pathname).toBe('/dashboard/ia');
    expect(u.searchParams.get('onglet')).toBe('cli');
    expect(u.searchParams.get('connecter')).toBe('claude');
    expect(u.searchParams.get('app')).toBe('crm');
    expect(screen.getByRole('tab', { name: 'Terminal (CLI)' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('tabpanel', { name: 'Terminal (CLI)' }).hasAttribute('hidden')).toBe(false);
  });

  it('au clavier : flèche droite passe au second onglet, Début revient au premier, le focus suit', () => {
    render(<OngletsIa ongletInitial="mcp" mcp={<p>MCP</p>} cli={<p>CLI</p>} kit={<p>KIT</p>} />);
    const mcp = screen.getByRole('tab', { name: 'Assistant IA (MCP)' });
    const cli = screen.getByRole('tab', { name: 'Terminal (CLI)' });
    expect(mcp.tabIndex).toBe(0);
    expect(cli.tabIndex).toBe(-1);
    mcp.focus();
    fireEvent.keyDown(mcp, { key: 'ArrowRight' });
    expect(cli.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(cli);
    fireEvent.keyDown(cli, { key: 'Home' });
    expect(mcp.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(mcp);
    fireEvent.keyDown(mcp, { key: 'ArrowLeft' });
    // Flèche gauche depuis le premier boucle sur le dernier onglet, « Kit agent » (VER-285).
    expect(screen.getByRole('tab', { name: 'Kit agent' }).getAttribute('aria-selected')).toBe('true');
  });

  it('chaque onglet pointe son panneau (aria-controls / aria-labelledby) et la liste a un nom', () => {
    render(<OngletsIa ongletInitial="mcp" mcp={<p>MCP</p>} cli={<p>CLI</p>} kit={<p>KIT</p>} />);
    expect(screen.getByRole('tablist', { name: "Façon d'utiliser Veridian" })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Assistant IA (MCP)' }).getAttribute('aria-controls')).toBe('panneau-mcp');
    expect(screen.getByRole('tabpanel', { name: 'Assistant IA (MCP)' }).id).toBe('panneau-mcp');
  });
});

describe('onglet MCP', () => {
  it("l'adresse unique de la porte, exacte, avec son bouton Copier", () => {
    const h = renderToStaticMarkup(<PanneauMcp liens={LIENS} appsPorte={[]} />);
    expect(h).toContain(`<code class="rounded bg-muted px-2 py-1 text-xs break-all">${ADRESSE}</code>`);
    expect(h).toContain('aria-label="Copier l&#x27;adresse : copier dans le presse-papiers"');
  });

  it('la commande Claude Code et les trois blocs Codex sont exacts', () => {
    const h = renderToStaticMarkup(<PanneauMcp liens={LIENS} appsPorte={[]} />);
    expect(h).toContain('claude mcp add --transport http veridian https://app.veridian.site/api/mcp');
    expect(CONFIG_CODEX).toBe('[mcp_servers.veridian]\nurl = "https://app.veridian.site/api/mcp"');
    expect(COMMANDE_CODEX).toBe('codex mcp add veridian --url https://app.veridian.site/api/mcp');
    expect(COMMANDE_CODEX_LOGIN).toBe('codex mcp login veridian');
    expect(h).toContain(COMMANDE_CODEX);
    expect(h).toContain(COMMANDE_CODEX_LOGIN);
  });

  it('les boutons d\'installation existants restent', () => {
    const h = renderToStaticMarkup(<PanneauMcp liens={LIENS} appsPorte={[{ appKey: 'crm', label: 'Le CRM' }]} />);
    for (const t of ['Ajouter à Claude', 'Ouvrir ChatGPT', 'Ajouter à Cursor', 'Ajouter à VS Code']) expect(h).toContain(t);
    expect(h).toContain('>Le CRM</li>');
  });
});

describe('onglet CLI', () => {
  it("l'installation exacte, le code de connexion renvoyé vers la page device", () => {
    const h = renderToStaticMarkup(<PanneauCli />);
    expect(COMMANDE_INSTALLATION_CLI).toBe(
      'curl -fsSL https://app.veridian.site/cli/veridian.mjs -o ~/.local/bin/veridian && chmod +x ~/.local/bin/veridian',
    );
    // Le rendu HTML échappe « & » : la commande attendue est comparée sous sa forme échappée.
    expect(h).toContain(COMMANDE_INSTALLATION_CLI.replaceAll('&', '&amp;'));
    expect(h).toContain('href="https://app.veridian.site/oauth/device"');
  });

  it('login, whoami, logout et jeton sont exacts, chacun avec son bouton Copier', () => {
    const textes = COMMANDES_CLI.map((c) => c.texte);
    expect(textes).toEqual(['veridian login', 'veridian whoami', 'veridian logout', 'veridian jeton crm']);
    const h = renderToStaticMarkup(<PanneauCli />);
    for (const t of textes) {
      expect(h).toContain(`<code class="rounded bg-muted px-2 py-1 text-xs break-all">${t}</code>`);
      expect(h).toContain(`aria-label="Copier : ${t} : copier dans le presse-papiers"`);
    }
  });
});
