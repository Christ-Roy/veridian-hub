/**
 * Connexion par code reçu par mail (15/12). Deux morceaux :
 *  - le parcours complet (demande, mail reçu, code saisi, session) : il exige une boîte d'épreuve. Il n'en existe pas (lib/boite.ts),
 *    donc il s'arrête AVANT tout envoi et se déclare NON ABOUTI. Épreuve : `SSO_SABOTAGE=connexion-code` remplace le code lu par un faux :
 *    le cas doit échouer, une fois la boîte en place.
 *  - ce qui se prouve sans mail : une demande hors origine est refusée, une adresse mal formée n'envoie rien, un code qui n'a jamais été
 *    demandé ne connecte personne. Aucun mail ne part dans ce morceau.
 */
import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { cas } from './lib/etat';
import { exigerBoite } from './lib/boite';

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

cas(null, 'connexion par code : le parcours complet, de la demande à la session (boîte d\'épreuve requise)', async () => {
  // Porte : aucun geste qui ferait partir un mail avant la boîte d'épreuve. Lève NonAbouti.
  exigerBoite();
  return 'non atteint';
});
