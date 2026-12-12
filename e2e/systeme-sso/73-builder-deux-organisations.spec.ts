/**
 * Cas 73, côté Builder (parente, 12/12, après le défaut corrigé chez Builder en 2222d37 : `orgs[0]` pouvait être l'organisation d'un autre).
 * M est propriétaire de SA organisation et simple membre de celle de O. M se connecte au Builder par l'OIDC du Hub :
 *   - l'espace que le Builder lui attribue (`espace` de sa découverte) est SA organisation, où il est `owner` ;
 *   - il ne prend jamais l'espace de O, ni n'y devient propriétaire ;
 *   - O, connecté à son tour, a pour espace sa propre organisation, en `owner`.
 * Aucun ordre de `veridian_orgs` n'est garanti (contrat OIDC-FOURNISSEUR) : le verdict ne dépend pas de l'ordre rendu par le Hub, il le note.
 * Lecture : la découverte signée v2 du Builder (`GET /api/users/by-email`, 5f0e70f), écrite au callback OIDC. Captures : `.run/captures/73-builder-*.png`.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { admin, lookup, secretDe } from './lib/hub-admin';
import { contexteDe } from './lib/monde';
import { creerCompteProuve, type Compte } from './lib/parcours';
import { signatureVersApp } from './lib/signature-app';
import { RUN_DIR } from './lib/versions';

const BUILDER = process.env.BUILDER_URL || 'https://builder.app.veridian.site';
const CAPTURES = join(RUN_DIR, 'captures');
type Espace = { workspace_id?: string; hub_tenant_id?: string | null; role?: string; nom?: string };
type Decouverte = { found?: boolean; espace?: Espace | null; workspaces?: Espace[] };

async function decouverte(c: Compte): Promise<Decouverte> {
  const url = `${BUILDER}/api/users/by-email?hub_user_id=${encodeURIComponent(c.hubUserId ?? "")}&email=${encodeURIComponent(c.email)}`;
  const r = await fetch(url, { headers: signatureVersApp('builder', secretDe('BUILDER_HUB_API_SECRET'), 'GET', url), signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!r) throw new NonAbouti('Builder : découverte injoignable');
  if (!r.ok) throw new NonAbouti(`Builder : découverte HTTP ${r.status}`);
  return ((await r.json().catch(() => null)) ?? {}) as Decouverte;
}

/** Entre dans le Builder avec la seule session du Hub ; clique « Se connecter » s'il est proposé (la copie s'écrit au callback OIDC). */
async function seConnecter(browser: Browser, ctxHub: BrowserContext, nom: string): Promise<string> {
  const hub = new URL(HUB_URL).hostname;
  const cookies = (await ctxHub.storageState()).cookies.filter((c) => c.domain.replace(/^\./, '') === hub);
  const ctx = await browser.newContext({ storageState: { cookies, origins: [] } });
  const vues: string[] = [];
  try {
    const page = await ctx.newPage();
    page.on('request', (r) => r.isNavigationRequest() && vues.push(new URL(r.url()).host + new URL(r.url()).pathname));
    await page.goto(`${BUILDER}/`, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    const bouton = page.getByRole('link', { name: /se connecter/i }).or(page.getByRole('button', { name: /se connecter/i })).first();
    if (await bouton.isVisible().catch(() => false)) {
      await bouton.click().catch(() => undefined);
      await page.waitForURL((u) => u.hostname === new URL(BUILDER).hostname && !/\/(auth|oidc|login|api\/auth)/.test(u.pathname), { timeout: 45_000 }).catch(() => undefined);
      await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => undefined);
    }
    mkdirSync(CAPTURES, { recursive: true });
    await page.screenshot({ path: join(CAPTURES, `73-builder-${nom}.png`), fullPage: false }).catch(() => undefined);
    if (!vues.some((v) => v.startsWith(`${hub}/oidc/auth`))) throw new NonAbouti(`Builder : ${nom} n'est pas passé par /oidc/auth (${vues.slice(0, 8).join(' → ')})`);
    return vues.slice(0, 8).join(' → ');
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

const tenantDe = async (c: Compte) => {
  const t = (await lookup(c.email)).json?.tenants?.[0] as { id: string } | undefined;
  if (!t) throw new NonAbouti(`organisation de ${c.email.split('@')[0]} introuvable`);
  return t.id;
};

cas(null, 'Builder : un propriétaire, simple membre d\'une autre organisation, a pour espace la sienne et ne prend jamais celle de l\'autre', async ({ browser }) => {
  const O = await creerCompteProuve(browser, 'bldo');
  const M = await creerCompteProuve(browser, 'bldm');
  const T = await tenantDe(O);
  const Tm = await tenantDe(M);
  if (T === Tm) throw new NonAbouti('les deux comptes partagent la même organisation : rien à juger');
  const ajout = await admin('POST', `tenants/${T}/members`, { email: M.email, role: 'member' });
  if (![200, 201, 207].includes(ajout.status)) throw new NonAbouti(`membre non ajouté : HTTP ${ajout.status}`);
  for (const c of [O, M]) await admin('POST', 'tenants/app-access', { user_email: c.email, app: 'builder', enabled: true }).catch(() => undefined);
  const hubO = await contexteDe(browser, O);
  const hubM = await contexteDe(browser, M);
  try {
    const parcoursM = await seConnecter(browser, hubM, 'membre');
    const dM = await decouverte(M);
    if (!dM.found || !dM.espace) throw new NonAbouti(`Builder ne connaît pas M après sa connexion (${parcoursM})`);
    const ordre = (dM.workspaces ?? []).map((w) => (w.hub_tenant_id === Tm ? 'sienne' : w.hub_tenant_id === T ? 'celle de O' : 'autre')).join(', ');
    if (dM.espace.hub_tenant_id === T) throw new Error(`M a pour espace l'organisation de O (ordre de la copie : ${ordre})`);
    if ((dM.workspaces ?? []).some((w) => w.hub_tenant_id === T && /^owner$/i.test(w.role ?? ''))) throw new Error(`M est propriétaire de l'organisation de O (ordre : ${ordre})`);
    if (dM.espace.hub_tenant_id !== Tm) throw new Error(`l'espace de M n'est pas sa propre organisation (${dM.espace.hub_tenant_id ?? '-'} ; ordre : ${ordre})`);
    if (!/^owner$/i.test(dM.espace.role ?? '')) throw new Error(`M n'est pas owner de sa propre organisation (${dM.espace.role ?? '-'})`);
    const parcoursO = await seConnecter(browser, hubO, 'proprietaire');
    const dO = await decouverte(O);
    if (dO.espace?.hub_tenant_id !== T || !/^owner$/i.test(dO.espace?.role ?? '')) throw new Error(`O n'a pas sa propre organisation en owner (${dO.espace?.hub_tenant_id ?? '-'}, ${dO.espace?.role ?? '-'} ; ${parcoursO})`);
    const membreChezO = (dM.workspaces ?? []).find((w) => w.hub_tenant_id === T);
    return `M : espace = sa propre organisation (owner) ; organisation de O ${membreChezO ? `listée en ${membreChezO.role}` : 'non listée'} ; ordre de la copie : ${ordre} ; O : espace = la sienne (owner) ; parcours M ${parcoursM}`;
  } finally {
    await hubO.close().catch(() => undefined);
    await hubM.close().catch(() => undefined);
  }
}, { timeout: 600_000 });
