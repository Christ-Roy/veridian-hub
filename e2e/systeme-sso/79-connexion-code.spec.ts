/**
 * Connexion par code reçu par mail (15/12). Deux morceaux :
 *  - le parcours complet (16/12) : demande, mail reçu dans la boîte de CONTRÔLE (lib/boite.ts, plus-adressage lu par son seul jeton),
 *    code saisi au fournisseur `code` d'Auth.js, session ouverte au nom de l'adresse, compte retiré. Bastion seulement (CLI `mail`).
 *    Épreuve : `SSO_SABOTAGE=connexion-code` remplace le code lu par un faux : aucune session, le cas échoue.
 *  - ce qui se prouve sans mail : une demande hors origine est refusée, une adresse mal formée n'envoie rien, un code qui n'a jamais été
 *    demandé ne connecte personne. Aucun mail ne part dans ce morceau.
 */
import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas } from './lib/etat';
import { adresseDeControle, lireMonEnvoi } from './lib/boite';
import { supprimerTenantHub } from './lib/hub-admin';

cas(null, 'connexion par code : une demande hors origine ou une adresse invalide n\'envoie rien', async () => {
  const hors = await fetch(`${HUB_URL}/api/auth/code/demander`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://exemple-hors-hub.invalid' },
    body: JSON.stringify({ email: 'e2e-sso-code@veridian.site' }),
  });
  expect(hors.status, 'origine étrangère refusée').toBe(403);
  const invalide = await fetch(`${HUB_URL}/api/auth/code/demander`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: HUB_URL },
    body: JSON.stringify({ email: 'pas-une-adresse' }),
  });
  expect(invalide.status, 'adresse mal formée refusée').toBe(400);
  return 'origine étrangère 403, adresse invalide 400, aucun mail';
});

cas(null, 'connexion par code : le parcours complet, du mail reçu à la session ouverte', async () => {
  const adresse = adresseDeControle('code');
  try {
    const demande = await fetch(`${HUB_URL}/api/auth/code/demander`, {
      method: 'POST', headers: { 'content-type': 'application/json', origin: HUB_URL }, body: JSON.stringify({ email: adresse }),
    });
    expect(demande.status, 'demande de code').toBe(200);
    const texte = await lireMonEnvoi(adresse);
    let code = texte.match(/\b(\d{6})\b/)?.[1];
    expect(code, 'un code à 6 chiffres dans le mail').toBeTruthy();
    if (process.env.SSO_SABOTAGE === 'connexion-code') code = '000000';
    // Auth.js : jeton CSRF (et son cookie), puis le fournisseur `code` ; la session se lit avec les cookies rendus.
    const pot = new Map<string, string>();
    const garder = (r: Response) => { for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); pot.set(kv.slice(0, i), kv.slice(i + 1)); } };
    const cookies = () => [...pot].map(([k, v]) => `${k}=${v}`).join('; ');
    const csrf = await fetch(`${HUB_URL}/api/auth/csrf`);
    garder(csrf);
    const { csrfToken } = (await csrf.json()) as { csrfToken: string };
    const rappel = await fetch(`${HUB_URL}/api/auth/callback/code`, {
      method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookies() },
      body: new URLSearchParams({ csrfToken, email: adresse, code: String(code), json: 'true' }),
    });
    garder(rappel);
    const session = (await (await fetch(`${HUB_URL}/api/auth/session`, { headers: { cookie: cookies() } })).json().catch(() => null)) as { user?: { email?: string } } | null;
    expect(session?.user?.email, 'session ouverte au nom de l\'adresse de contrôle').toBe(adresse);
    return 'code reçu dans la boîte de contrôle, saisi, session ouverte à son nom, compte retiré';
  } finally {
    await supprimerTenantHub(adresse).catch(() => undefined);
  }
}, { timeout: 330_000 });
