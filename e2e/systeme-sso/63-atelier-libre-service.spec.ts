/**
 * « Connecter Claude » en libre-service (VER-278, Robert 29/11 ; CONTRAT-HUB §5.24.2) : le clic de l'utilisateur fait naître
 * l'atelier de son espace, sans aucun geste de notre part, et la suppression du compte le ferme.
 * Compte d'essai neuf, arrivé d'une app par `?connecter=claude&app=crm` :
 * 1. rien ne part au chargement : l'état reste « rien » (l'initiative est celle de l'utilisateur, jamais de l'app) ;
 * 2. le clic sur `[data-veridian-ia="connecter-claude"]` dispatche l'atelier ; l'écran attend sa naissance puis montre le lien
 *    de connexion d'Anthropic (claude.ai ou anthropic.com) et le champ du code ; l'état lu au catalogue Nomad est « ne » ;
 * 3. la suppression du compte efface la connexion du compte dans l'atelier et le ferme (issue `atelier` du delete-tenant).
 * La connexion Claude elle-même (le code d'Anthropic) n'est jamais jouée : elle demande un vrai compte Claude.
 * Épreuve : `SSO_SABOTAGE=atelier-sans-clic` attend « ne » avant tout clic : le cas doit échouer.
 */
import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas, NonAbouti } from './lib/etat';
import { supprimerTenantHub } from './lib/hub-admin';
import { contexteDe } from './lib/monde';
import { creerCompteProuve } from './lib/parcours';

type Etat = { etat?: string; error?: string };
type Issue = { app: string; cible: string; ok: boolean; detail: string };

cas(null, 'Connecter Claude : le clic fait naître l\'atelier de l\'espace, sans geste de notre part ; la suppression du compte le ferme', async ({ browser }) => {
  const E = await creerCompteProuve(browser, 'atelier');
  if (!E.tenantId) throw new NonAbouti('compte d\'essai sans organisation');
  const ctx = await contexteDe(browser, E);
  const etat = async (): Promise<Etat> => {
    const r = await ctx.request.get(`${HUB_URL}/api/ia/atelier/connecter?tenant_id=${encodeURIComponent(E.tenantId!)}`);
    return (await r.json().catch(() => ({ error: `HTTP ${r.status()}` }))) as Etat;
  };
  let supprime = false;
  try {
    const page = await ctx.newPage();
    await page.goto(`${HUB_URL}/dashboard/ia?connecter=claude&app=crm`, { waitUntil: 'domcontentloaded' });
    const bouton = page.locator('[data-veridian-ia="connecter-claude"]');
    await bouton.waitFor({ state: 'visible', timeout: 30_000 });
    await expect(page.getByText(/vous propose de connecter Claude/)).toBeVisible();

    // 1. Rien ne part au chargement, même arrivé d'une app.
    await page.waitForTimeout(5_000);
    const avant = await etat();
    await page.screenshot({ path: '.run/captures/atelier-1-avant-clic.png', fullPage: true });
    if (avant.error === 'nomad_non_configure') throw new NonAbouti('le Hub servi ne voit pas Nomad (nomad_non_configure)');
    if (process.env.SSO_SABOTAGE === 'atelier-sans-clic') expect(avant.etat, 'épreuve : « ne » attendu avant tout clic').toBe('ne');
    expect(avant.etat, 'aucun atelier avant le clic de l\'utilisateur').toBe('rien');

    // 2. Le clic : l'atelier naît, l'écran passe au lien d'Anthropic et au champ du code.
    const debut = Date.now();
    // La réponse du POST se lit : un refus nommé (non_membre, atelier_coupe, nomad_non_configure, 403 croisée…) dit pourquoi
    // l'écran n'avance pas, au lieu d'attendre 300 s un lien qui ne viendra pas (cas rouge du 29/11, sans aucun audit).
    const reponse = page.waitForResponse((r) => r.url().includes('/api/ia/atelier/connecter') && r.request().method() === 'POST', { timeout: 30_000 });
    await bouton.click();
    const r = await reponse;
    const corps = (await r.text().catch(() => '')).slice(0, 200);
    if (!r.ok()) {
      await page.screenshot({ path: '.run/captures/atelier-2-refus.png', fullPage: true });
      throw new Error(`POST connecter : HTTP ${r.status()} ${corps}`);
    }
    const lien = page.getByRole('link', { name: /page de connexion d.Anthropic/ });
    const vu = await lien.waitFor({ state: 'visible', timeout: 300_000 }).then(() => true, () => false);
    if (!vu) {
      await page.screenshot({ path: '.run/captures/atelier-2-sans-lien.png', fullPage: true });
      const texte = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ');
      // Le message d'échec de l'écran porte son code « (code : …) » : c'est lui qui dit pourquoi, pas le début de la page.
      const message = (texte.match(/[^.]*\(code : [^)]+\)/)?.[0] ?? texte.slice(-200)).trim();
      throw new Error(`l'atelier n'a pas fini de naître en 300 s (POST : ${r.status()} ${corps} ; état : ${JSON.stringify(await etat())} ; écran : « ${message} »)`);
    }
    const naissanceS = Math.round((Date.now() - debut) / 1000);
    await page.screenshot({ path: '.run/captures/atelier-2-apres-clic.png', fullPage: true });
    const href = (await lien.getAttribute('href')) ?? '';
    expect(new URL(href).host, 'lien de connexion chez Anthropic').toMatch(/(^|\.)(claude\.ai|anthropic\.com)$/);
    await expect(page.getByLabel('Code de connexion')).toBeVisible();
    const apres = await etat();
    expect(apres.etat, 'atelier inscrit au catalogue Nomad après le clic').toBe('ne');

    // 2bis. Le geste de Robert du 30/11 : « Débrancher et fermer » (l'atelier sort, Nomad le garde inscrit quelques secondes),
    // puis « Connecter Claude » aussitôt depuis une page fraîche. Le clic doit mener au lien d'Anthropic, jamais à
    // « La connexion n'a pas pu démarrer ». Rouge sur la version d'avant (10:19:56, ECONNREFUSED vers l'atelier fermé).
    const fin = await page.evaluate(async (t) => {
      const r = await fetch('/api/ia/atelier/fermer', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenant_id: t }) });
      return `${r.status} ${(await r.text()).slice(0, 120)}`;
    }, E.tenantId!);
    expect(fin, 'débrancher et fermer').toMatch(/^200 .*"ferme":true/);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await bouton.waitFor({ state: 'visible', timeout: 30_000 });
    const t1 = Date.now();
    await bouton.click();
    const relien = await Promise.race([
      lien.waitFor({ state: 'visible', timeout: 120_000 }).then(() => 'lien'),
      page.getByText(/n'a pas pu démarrer|\(code : /).waitFor({ state: 'visible', timeout: 120_000 }).then(() => 'echec'),
    ]).catch(() => 'rien');
    await page.screenshot({ path: '.run/captures/atelier-2bis-reconnexion.png', fullPage: true });
    if (relien !== 'lien') {
      const texte = (await page.locator('main').innerText().catch(() => '')).replace(/\s+/g, ' ');
      throw new Error(`reconnexion juste après la déconnexion : ${relien} (écran : « ${(texte.match(/[^.]*(n'a pas pu démarrer|\(code : [^)]+\))[^.]*/)?.[0] ?? texte.slice(-200)).trim()} »)`);
    }
    const reconnexionS = Math.round((Date.now() - t1) / 1000);

    // 3. La suppression du compte efface sa connexion dans l'atelier et le ferme.
    const sup = await supprimerTenantHub(E.email);
    supprime = sup.status < 300;
    expect(sup.status, 'suppression du compte').toBeLessThan(300);
    const issues = ((sup.json as { apps?: Issue[] }).apps ?? []).filter((i) => i.app === 'atelier');
    expect(issues, 'issue atelier du delete-tenant').toEqual([{ app: 'atelier', cible: E.tenantId, ok: true, detail: 'connexion effacée, fermé' }]);
    return `atelier né en ${naissanceS} s après le clic, rien avant ; déconnecté puis reconnecté en ${reconnexionS} s ; fermé à la suppression du compte`;
  } finally {
    await ctx.close();
    if (!supprime) await supprimerTenantHub(E.email).catch(() => undefined);
  }
}, { timeout: 600_000 });
