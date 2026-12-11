// @vitest-environment node
/** Page Assistants IA : le connecteur d'abord. Une clé d'API n'est offerte que pour la fenêtre du CRM, repliée (Robert, 25/11). */
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ branchements: vi.fn(), ouvertes: vi.fn(), tenants: vi.fn(), apps: vi.fn(), etat: vi.fn(async () => 'rien') }));
vi.mock('@/auth', () => ({ auth: async () => ({ user: { id: 'i' } }) }));
vi.mock('next/navigation', () => ({ redirect: (u: string) => { throw new Error(`redirect ${u}`); } }));
vi.mock('@/lib/ia/atelier', () => ({ FOURNISSEUR_ABONNEMENT: 'claude-abonnement', adresseAtelierDuTenant: async () => undefined, premierEspaceOuvert: async () => null }));
vi.mock('@/lib/ia/atelier-dispatch', () => ({ etatAtelier: () => m.etat() }));
vi.mock('@/lib/ia/branchements', () => ({ branchementsDe: () => m.branchements() }));
vi.mock('@/lib/mcp/catalogue', () => ({ espacesDe: async () => [{ id: 'A', nom: 'Atelier' }], appsDe: () => m.apps() }));
vi.mock('@/lib/mcp/connexions', () => ({ connexionsActives: async () => [] }));
vi.mock('@/lib/tenant-apps', () => ({ getEnabledGatedApps: () => m.ouvertes() }));
vi.mock('@/app/dashboard/ia/connexions-ia-actions', () => ({ couperConnexionIa: async () => {} }));
vi.mock('@/lib/prisma', () => ({ prisma: { user: { findUnique: async () => ({ supabaseUserId: 'u' }) }, iaActivation: { findMany: async () => [] }, tenant: { findMany: () => m.tenants() } } }));

import Page from '@/app/dashboard/ia/page';
import { MonIa } from '@/app/dashboard/ia/MonIa';

const html = async (q: Record<string, string> = {}) => renderToStaticMarkup(await Page({ searchParams: Promise.resolve(q) }));
const CLE = { fournisseur: 'anthropic', modele: 'm', cleFin: 'abcd' };
beforeEach(() => {
  m.branchements.mockResolvedValue([]);
  m.ouvertes.mockResolvedValue(new Set());
  m.tenants.mockResolvedValue([{ id: 'A', metadata: { crm: { workspace_id: 'w' } } }]);
  m.apps.mockResolvedValue([{ appKey: 'notifuse', label: 'Mail' }, { appKey: 'prospection', label: 'Atlas' }]);
  m.etat.mockResolvedValue('rien');
});

describe('/dashboard/ia : « Connecter Claude », la seule entrée IA (VER-278)', () => {
  it('le bouton porte la marque fixe et vient avant tout le reste ; rien ne part au chargement', async () => {
    const h = await html({ connecter: 'claude', app: 'crm' });
    expect(h).toContain('data-veridian-ia="connecter-claude"');
    expect(h.indexOf('data-veridian-ia="connecter-claude"')).toBeLessThan(h.indexOf('Ajouter à Claude'));
    expect(h).toContain('Le CRM vous propose de connecter Claude');
    expect(h).toContain('>Connecter Claude</button>');
  });
  it('connecté : « Débrancher et fermer », plus de bouton de connexion', async () => {
    m.etat.mockResolvedValue('ne');
    m.branchements.mockResolvedValue([{ fournisseur: 'claude-abonnement', modele: 'max', cleFin: '' }]);
    const h = await html();
    expect(h).toContain('Débrancher et fermer');
    expect(h).not.toContain('data-veridian-ia="connecter-claude"');
  });
  it('retour : suivi seulement vers une app déclarée', async () => {
    m.etat.mockResolvedValue('ne');
    m.branchements.mockResolvedValue([{ fournisseur: 'claude-abonnement', modele: 'max', cleFin: '' }]);
    expect(await html({ connecter: 'claude', app: 'crm', retour: 'https://robert.crm.app.veridian.site/objects' })).toContain('href="https://robert.crm.app.veridian.site/objects"');
    const h = await html({ connecter: 'claude', app: 'crm', retour: 'https://evil.example/x' });
    expect(h).not.toContain('evil.example');
  });
  it('?cle=1 : l\'option clé d\'API arrive dépliée ; sinon repliée', async () => {
    m.ouvertes.mockResolvedValue(new Set(['twenty']));
    expect(await html()).toContain('Utiliser une clé d&#x27;API à la place');
    expect(await html()).not.toContain('<details class="rounded-lg border border-border p-4" open=""');
    expect(await html({ cle: '1' })).toContain('<details class="rounded-lg border border-border p-4" open=""');
  });
});

describe('/dashboard/ia', () => {
  it('le connecteur d\'abord, avec les apps que l\'IA atteint', async () => {
    const h = await html();
    expect(h).toContain('Ajouter à Claude');
    expect(h.indexOf('Ajouter à Claude')).toBeLessThan(h.indexOf('Assistants connectés'));
    for (const a of ['Mail', 'Atlas']) expect(h).toContain(`>${a}</li>`);
  });
  it('?onglet=cli ouvre le terminal ; sans paramètre, MCP ; l\'adresse MCP est exacte', async () => {
    const actif = (h: string, id: string) => new RegExp(`id="onglet-${id}"[^>]*aria-selected="true"`).test(h);
    const defaut = await html();
    expect(actif(defaut, 'mcp')).toBe(true);
    expect(defaut).toContain('https://app.veridian.site/api/mcp');
    const cli = await html({ onglet: 'cli' });
    expect(actif(cli, 'cli')).toBe(true);
    expect(cli).toContain('veridian jeton crm');
  });
  it('?tenant= choisit l\'espace de la carte « Connecter Claude » s\'il est à l\'utilisateur', async () => {
    m.etat.mockResolvedValue('ne');
    m.branchements.mockResolvedValue([{ fournisseur: 'claude-abonnement', modele: 'max', cleFin: '' }]);
    m.tenants.mockResolvedValue([]);
    const h = await html({ tenant: 'A' });
    expect(h).toContain('Débrancher et fermer');
  });
  it('sans CRM, aucune clé proposée, Academy comprise', async () => {
    expect(await html()).not.toContain('type="password"');
    m.ouvertes.mockResolvedValue(new Set(['academy']));
    const h = await html();
    expect([h.includes('type="password"'), h.includes('Avancé'), h.includes('clé d')]).toEqual([false, false, false]);
  });
  it('avec le CRM : repliée, facultative, après le connecteur', async () => {
    m.ouvertes.mockResolvedValue(new Set(['twenty']));
    const h = await html();
    expect(h).toContain('<details');
    expect(h).not.toContain('<details open');
    expect(h.indexOf('Ajouter à Claude')).toBeLessThan(h.indexOf('type="password"'));
    expect(h.slice(h.indexOf('<details'), h.indexOf('type="password"'))).toContain('Facultatif');
  });
  it('une clé déjà branchée reste visible et débranchable', async () => {
    m.ouvertes.mockResolvedValue(new Set(['twenty']));
    m.branchements.mockResolvedValue([CLE]);
    const h = await html();
    for (const t of ['clé terminant par abcd', 'Débrancher', 'Allumé']) expect(h).toContain(t);
    m.ouvertes.mockResolvedValue(new Set());
    expect(await html()).toContain('Débrancher');
  });
});

it('MonIa : plus jamais « coupé par défaut », la clé repliée', () => {
  const h = renderToStaticMarkup(<MonIa branchements={[]} espaces={[]} activations={[]} apps={[]} />);
  expect(h).not.toContain('Coupé par défaut');
  expect(h.indexOf('<details')).toBeLessThan(h.indexOf('type="password"'));
});
