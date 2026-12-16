/**
 * Organisation par la CLI `veridian` (15/12, docs/CONTRAT-CLI.md §7, ordre de Robert : le CLI client couvre les gestes d'organisation).
 *
 * Organisation de test (jamais un client) dont P est propriétaire et M membre (non admin). Chacun se connecte par la vraie CLI servie par le Hub
 * (`veridian login`, validé dans son navigateur) :
 * 1. P règle son organisation par `veridian hub organisation_regler` : le nom affiché change, relu par `veridian hub mon_compte` ;
 * 2. P lit les comptes de service de son organisation (`veridian hub organisation_comptes_service`) ;
 * 3. M, membre, est REFUSÉ sur le même geste : le nom ne change pas, et la liste des comptes de service lui est refusée ;
 * 4. X, hors de l'organisation, ne voit même pas son espace : le réglage ne passe pas.
 * Non couvert ici, dit tel quel : l'invitation d'un membre depuis l'écran Membres (`/api/organisations/membres`) est mesurée par le cas 82 ;
 * l'invitation par mail d'une adresse libre reste sans boîte d'épreuve (e2e/systeme-sso/lib/boite.ts) : NON ABOUTI pour ce geste.
 *
 * Épreuve : `SSO_SABOTAGE=membre-admin` fait de M un administrateur : son réglage passe, le cas doit donc échouer.
 * Les comptes et l'organisation sont retirés par le ménage de la batterie.
 */
import { expect } from '@playwright/test';

import { HUB_URL } from './lib/cibles';
import { connecter } from './lib/cli-veridian';
import { cas, NonAbouti } from './lib/etat';
import { adminOk, lookup, marquerTest } from './lib/hub-admin';
import { creerCompteProuve } from './lib/parcours';

const NOM_P = 'TEST ORG 80 PAR LE PROPRIETAIRE';
const NOM_M = 'TEST ORG 80 PAR LE MEMBRE';

cas(null, 'organisation par la CLI : le propriétaire règle son organisation ; un membre est refusé sur le même geste', async ({ browser }) => {
  if (/staging/.test(HUB_URL)) throw new NonAbouti('épreuve de prod (organisation réelle du Hub)');
  const P = await creerCompteProuve(browser, 'orgprop');
  const M = await creerCompteProuve(browser, 'orgmem', undefined, true);
  const X = await creerCompteProuve(browser, 'orgdehors', undefined, true);
  const T = (await lookup(P.email)).json?.tenants?.[0] as { id: string; slug?: string } | undefined;
  if (!T?.slug) throw new NonAbouti('compte de test sans organisation');
  const espace = ['--espace', T.slug];
  await marquerTest(T.id);
  await adminOk('PUT', `organisations/${T.id}`, { type: 'organisation', nom_affiche: 'TEST ORG 80', modules: ['notifuse'] });
  await adminOk('POST', `tenants/${T.id}/members`, process.env.SSO_SABOTAGE === 'membre-admin'
    ? { hub_user_id: M.hubUserId, role: 'admin' }
    : { hub_user_id: M.hubUserId });

  // 1 et 2 : le propriétaire, par la CLI.
  const { veridian: cliP } = await connecter(browser, P);
  const regle = await cliP(['hub', 'organisation_regler', '--nom_affiche', NOM_P, ...espace]);
  expect(regle.code, `propriétaire, organisation_regler : ${regle.texte.slice(0, 300)}`).toBe(0);
  expect(regle.texte, 'réglage enregistré').toMatch(/enregistre/);
  const compte = await cliP(['hub', 'mon_compte', ...espace]);
  expect(compte.texte, 'le nom réglé se lit dans mon_compte').toContain(NOM_P);
  const comptes = await cliP(['hub', 'organisation_comptes_service', ...espace]);
  expect(comptes.code, `propriétaire, comptes de service : ${comptes.texte.slice(0, 200)}`).toBe(0);

  // 3 : le membre est refusé sur le même geste, et sur la lecture des comptes de service.
  const { veridian: cliM } = await connecter(browser, M);
  const refuse = await cliM(['hub', 'organisation_regler', '--nom_affiche', NOM_M, ...espace]);
  expect([refuse.code === 0, /Propriétaire ou admin/.test(refuse.texte)], `membre, organisation_regler : ${refuse.texte.slice(0, 300)}`).toEqual([false, true]);
  const refuseComptes = await cliM(['hub', 'organisation_comptes_service', ...espace]);
  expect([refuseComptes.code === 0, /Propriétaire ou admin/.test(refuseComptes.texte)], `membre, comptes de service : ${refuseComptes.texte.slice(0, 200)}`).toEqual([false, true]);
  const relu = await cliP(['hub', 'mon_compte', ...espace]);
  expect([relu.texte.includes(NOM_M), relu.texte.includes(NOM_P)], 'le refus du membre n\'a rien réglé').toEqual([false, true]);

  // 4 : hors de l'organisation, rien ne passe.
  const { veridian: cliX } = await connecter(browser, X);
  const dehors = await cliX(['hub', 'organisation_regler', '--nom_affiche', NOM_M, ...espace]);
  expect([dehors.code === 0, dehors.texte.includes(NOM_M)], `hors de l'organisation : ${dehors.texte.slice(0, 200)}`).toEqual([false, false]);

  return `propriétaire : organisation_regler enregistré (nom relu par mon_compte), comptes de service lus ; membre : refusé (« Propriétaire ou admin ») sur le réglage et sur la liste, rien réglé ; hors de l'organisation : refusé. Non couvert : invitation par le Workspace (écran, mail sans boîte d'épreuve)`;
}, { timeout: 600_000 });
