/**
 * Boîte de lecture des épreuves par mail. ELLE N'EXISTE PLUS : Lark a été abandonné le 16/11/2026, et les comptes `pro` et `gmail` du CLI `mail` sont
 * la boîte de Robert, que personne ne lit, ne liste, ne cherche ni ne vide (parente, 25/11). Ne pas la remplacer par l'une d'elles, ni par un jeton
 * tiré de la base ou des journaux : ce ne serait plus le parcours d'un client. Tant qu'une boîte isolée n'existe pas, ces cas sont NON ABOUTIS, et
 * ils s'arrêtent AVANT d'envoyer quoi que ce soit.
 */
import { execFile } from 'node:child_process';

import { NonAbouti } from './etat';

export const ADRESSE_PREUVE = 'e2e-sso-preuve@veridian.site';
const RAISON = 'aucune boîte d\'épreuve : Lark abandonné le 16/11, la boîte de Robert ne se lit pas (parente, 25/11). Aucun mail envoyé.';

/** À appeler en premier, avant tout geste qui ferait partir un mail. */
export function exigerBoite(): void {
  throw new NonAbouti(RAISON);
}

export async function lienDePreuve(_adresse: string, _depuis: Date): Promise<string> {
  throw new NonAbouti(RAISON);
}

export async function attendreMail(_adresse: string, _objet: string, _depuis: Date): Promise<string> {
  throw new NonAbouti(RAISON);
}

/**
 * Boîte de CONTRÔLE (parente, 16/12) : depuis le 27/11, un agent peut ouvrir SES PROPRES envois de contrôle dans r.brunon@veridian.site,
 * et seulement ceux-là. Une adresse en plus-adressage, neuve à chaque cas, et une lecture filtrée sur ELLE (`mail search --to`), jamais une
 * liste de la boîte. Le CLI `mail` n'existe que sur le bastion : ailleurs, NON ABOUTI.
 */
export const adresseDeControle = (etiquette: string): string => `r.brunon+e2e${etiquette}${Date.now()}@veridian.site`;

const mailCli = (args: string[]): Promise<string> =>
  new Promise((ok) => execFile('mail', args, { timeout: 60_000 }, (err, stdout) => ok(err && !stdout ? '' : String(stdout))));

/** Le texte du premier mail reçu à `adresse` (et à elle seule), attendu jusqu'à 4 min. */
export async function lireMonEnvoi(adresse: string, delaiMs = 240_000): Promise<string> {
  if (!(await mailCli(['--help'])).includes('mail search')) throw new NonAbouti('CLI `mail` absent : ce cas se joue sur le bastion');
  const jour = new Date().toISOString().slice(0, 10);
  for (const fin = Date.now() + delaiMs; Date.now() < fin; await new Promise((r) => setTimeout(r, 10_000))) {
    const uid = (await mailCli(['search', '--account', 'pro', '--to', adresse, '--since', jour, '-n', '3'])).match(/\[(\d+)\]/)?.[1];
    if (uid) return mailCli(['read', '--account', 'pro', '--uid', uid]);
  }
  throw new Error(`aucun mail reçu à l'adresse de contrôle en ${delaiMs / 1000} s`);
}
