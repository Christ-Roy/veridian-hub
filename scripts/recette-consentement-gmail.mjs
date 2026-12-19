#!/usr/bin/env node
// Recette du client d'envoi Gmail (VER-296) jusqu'à l'écran Google, sans connexion Google ni consentement (geste de Robert) :
// un compte de test jetable s'inscrit et se connecte VRAIMENT (une session d'assistance est refusée à la connexion Gmail, à raison),
// Paramètres, Mail, « Connecter Gmail », puis la page Google. On lit le projet du client dans l'URL (préfixe numérique de client_id,
// public) et les scopes demandés, et on capture les écrans. Le compte se retire ensuite (`hub --env staging delete-tenant`).
// Usage : HUB=https://hub.staging.veridian.site COMPTE=e2e-ver296-<aléa>@veridian.site SESAME=<aléa> ATTENDU=493229977035 \
//           lourd --navigateur --secrets SESAME,COMPTE,HUB,ATTENDU node scripts/recette-consentement-gmail.mjs > sortie.txt
// Sortie 0 = client et scopes attendus, 1 = autre client ou scope de trop, 2 = parcours non abouti.
const { chromium } = await import('@playwright/test');
const HUB = (process.env.HUB ?? 'https://hub.staging.veridian.site').replace(/\/$/, '');
const COMPTE = process.env.COMPTE ?? '';
const SESAME = process.env.SESAME ?? '';
const ATTENDU = process.env.ATTENDU ?? '493229977035';
const SCOPES = ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.send'];
if (!/^e2e-[\w.-]+@veridian\.site$/.test(COMPTE) || SESAME.length < 12) { console.log('@@ECHEC COMPTE (e2e-…@veridian.site) ou SESAME absent'); process.exit(2); }
const img = async (nom, p) => console.log(`@@IMG ${nom}.png ${(await p.screenshot({ animations: 'disabled' })).toString('base64')}`);
const navigateur = await chromium.launch();
let code = 0;
try {
  const ctx = await navigateur.newContext({ locale: 'en-US', viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  // Le staging peut dormir : premier appel long. Inscription (409 = déjà inscrit par un essai précédent), puis vraie connexion.
  // Un staging qui se réveille répond 307 en boucle : on attend que /api/health rende 200 (3 min au plus).
  for (let i = 0; i < 36; i++) {
    const s = await ctx.request.get(`${HUB}/api/health`, { maxRedirects: 0, timeout: 10_000 }).then((r) => r.status()).catch(() => 0);
    if (s === 200) break;
    await new Promise((ok) => setTimeout(ok, 5000));
  }
  await p.goto(`${HUB}/login`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const ins = await ctx.request.post(`${HUB}/api/auth/signup`, { data: { email: COMPTE, password: SESAME } });
  if (ins.status() >= 300 && ins.status() !== 409) { console.log(`@@ECHEC inscription refusée : HTTP ${ins.status()}`); process.exit(2); }
  await p.locator('input[type=email], input[name=email]').first().fill(COMPTE);
  await p.locator('input[type=password]').first().fill(SESAME);
  await p.getByRole('button', { name: /^Se connecter$/i }).click();
  await p.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 45_000 }).catch(() => null);
  if (new URL(p.url()).pathname.startsWith('/login')) { console.log('@@ECHEC connexion par mot de passe non ouverte'); await img('0-connexion', p); process.exit(2); }
  await p.goto(`${HUB}/dashboard/settings/mail`, { waitUntil: 'networkidle' });
  await img('1-parametres-mail', p);
  const bouton = p.getByRole('link', { name: /Connecter|Reconnecter/i }).or(p.getByRole('button', { name: /Connecter|Reconnecter/i })).first();
  if (!(await bouton.count())) { console.log('@@ECHEC bouton « Connecter Gmail » introuvable'); process.exit(2); }
  await bouton.click();
  const arrivee = await p.waitForURL(/accounts\.google\.com/, { timeout: 30_000 }).then(() => true).catch(() => false);
  if (!arrivee) {
    // Pas de renvoi vers Google : on dit ce que le Hub a répondu à la place (503 non configuré, refus d'emprunt…).
    console.log(`@@ECHEC pas de renvoi vers Google : ${new URL(p.url()).pathname} répond « ${(await p.locator('body').innerText().catch(() => '')).slice(0, 200).replace(/\s+/g, ' ')} »`);
    await img('2-reponse-hub', p);
    process.exit(2);
  }
  await p.waitForLoadState('networkidle').catch(() => null);
  await img('2-ecran-google', p);
  // L'URL de départ (oauth2/v2/auth) porte client_id et scope ; Google peut la replier dans `continue` : on lit les deux.
  const u = new URL(p.url());
  const brut = decodeURIComponent(u.searchParams.get('continue') ?? '') + '&' + u.search;
  const client = brut.match(/client_id=(\d+)-/)?.[1] ?? '';
  // Le scope arrive parfois encodé deux fois (dans `continue`) : on décode jusqu'à stabilité.
  let s = (brut.match(/scope=([^&]+)/)?.[1] ?? '').replace(/\+/g, ' ');
  for (let i = 0; i < 3 && /%[0-9A-F]{2}/i.test(s); i++) s = decodeURIComponent(s);
  const scopes = s.split(/\s+/).filter(Boolean);
  console.log(`@@INFO projet du client : ${client || '(illisible)'} ; scopes : ${scopes.join(' ') || '(illisibles)'}`);
  if (client !== ATTENDU) { console.log(`@@ECHEC client d'un autre projet (attendu ${ATTENDU})`); code = 1; }
  const deTrop = scopes.filter((s) => !SCOPES.includes(s));
  if (!scopes.length || deTrop.length) { console.log(`@@ECHEC scopes inattendus : ${deTrop.join(' ') || 'aucun lu'}`); code = 1; }
} finally {
  await navigateur.close();
}
process.exit(code);
