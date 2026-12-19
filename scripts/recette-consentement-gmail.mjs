#!/usr/bin/env node
// Recette du client d'envoi Gmail (VER-296) jusqu'à l'écran Google, sans connexion Google ni consentement (geste de Robert) :
// session Hub ouverte par un lien à usage unique, Paramètres, Mail, « Connecter Gmail », puis la page Google. On lit le projet du client
// dans l'URL (préfixe numérique de client_id, public) et les scopes demandés, et on capture les deux écrans.
// Usage : LIEN_SESSION="$(hub --env staging open <email> --app hub --raison recette | tail -1)" ATTENDU=493229977035 \
//           lourd --navigateur --secrets LIEN_SESSION node scripts/recette-consentement-gmail.mjs > sortie.txt
// Sortie 0 = client et scopes attendus, 1 = autre client ou scope de trop, 2 = parcours non abouti.
const { chromium } = await import('@playwright/test');
const LIEN = process.env.LIEN_SESSION ?? '';
const ATTENDU = process.env.ATTENDU ?? '493229977035';
const SCOPES = ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/gmail.send'];
if (!/^https:\/\/\S+$/.test(LIEN)) { console.log('@@ECHEC LIEN_SESSION absent'); process.exit(2); }
const img = async (nom, p) => console.log(`@@IMG ${nom}.png ${(await p.screenshot({ animations: 'disabled' })).toString('base64')}`);
const navigateur = await chromium.launch();
let code = 0;
try {
  const ctx = await navigateur.newContext({ locale: 'en-US', viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  // Le staging peut dormir : premier appel long.
  await p.goto(LIEN, { waitUntil: 'networkidle', timeout: 120_000 }).catch(() => null);
  if (!new URL(p.url()).pathname.startsWith('/dashboard')) { console.log(`@@ECHEC session non ouverte (${new URL(p.url()).pathname})`); process.exit(2); }
  await p.goto(new URL('/dashboard/settings/mail', LIEN).toString(), { waitUntil: 'networkidle' });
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
  const scopes = (brut.match(/scope=([^&]+)/)?.[1] ?? '').replace(/\+/g, ' ').split(/\s+/).filter(Boolean);
  console.log(`@@INFO projet du client : ${client || '(illisible)'} ; scopes : ${scopes.join(' ') || '(illisibles)'}`);
  if (client !== ATTENDU) { console.log(`@@ECHEC client d'un autre projet (attendu ${ATTENDU})`); code = 1; }
  const deTrop = scopes.filter((s) => !SCOPES.includes(s));
  if (!scopes.length || deTrop.length) { console.log(`@@ECHEC scopes inattendus : ${deTrop.join(' ') || 'aucun lu'}`); code = 1; }
} finally {
  await navigateur.close();
}
process.exit(code);
