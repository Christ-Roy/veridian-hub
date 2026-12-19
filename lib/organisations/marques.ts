/**
 * Quelle marque se trouve au bout d'un lien d'outil (lib/organisations/liens.ts). Lue sur l'adresse seule, sans appel : la même adresse donne la
 * même icône partout dans le Hub (tableau de bord, sélecteur d'apps). Aucune marque reconnue : null, l'icône vient alors du site lui-même
 * (`imageUrl`, lib/organisations/favicon.ts) ou, à défaut, du type d'outil choisi par l'opérateur.
 */
import { MARQUES, type Marque, type SlugMarque } from './marques-traces';

export { MARQUES, type Marque, type SlugMarque };

const finit = (h: string, domaine: string) => h === domaine || h.endsWith(`.${domaine}`);

/** Règles dans l'ordre : la première qui répond gagne. `h` : hôte en minuscules, `p` : chemin en minuscules. */
const REGLES: ReadonlyArray<[SlugMarque, (h: string, p: string) => boolean]> = [
  ['stripe', (h) => finit(h, 'stripe.com')],
  ['gmail', (h) => h === 'mail.google.com'],
  ['googlecalendar', (h) => h === 'calendar.google.com'],
  ['googlemeet', (h) => h === 'meet.google.com'],
  ['googlesheets', (h, p) => h === 'docs.google.com' && p.startsWith('/spreadsheets')],
  ['googledocs', (h, p) => h === 'docs.google.com' && p.startsWith('/document')],
  ['googledrive', (h) => h === 'drive.google.com'],
  ['infomaniak', (h) => finit(h, 'infomaniak.com') || finit(h, 'ik.me') || finit(h, 'kdrive.infomaniak.com')],
  // Dolibarr s'installe chez le client : on le reconnaît à son dossier (/dolibarr, /doli26…) ou à son hôte.
  ['dolibarr', (h, p) => h.includes('dolibarr') || /^\/doli(barr)?[\w.-]*(\/|$)/.test(p)],
  ['medusa', (h) => h.startsWith('medusa.') || h.includes('.medusa.') || finit(h, 'medusajs.com') || finit(h, 'medusajs.app')],
  ['shopify', (h) => finit(h, 'myshopify.com') || finit(h, 'shopify.com')],
  ['prestashop', (h, p) => h.includes('prestashop') || /^\/admin[\w-]*\/index\.php/.test(p)],
  ['odoo', (h) => finit(h, 'odoo.com') || h.startsWith('odoo.')],
  ['woocommerce', (h, p) => p.includes('/wp-admin/') && p.includes('wc-')],
  ['wordpress', (h, p) => finit(h, 'wordpress.com') || p.startsWith('/wp-admin') || p.startsWith('/wp-login')],
  ['notion', (h) => finit(h, 'notion.so') || finit(h, 'notion.site')],
  ['github', (h) => finit(h, 'github.com')],
  ['zoom', (h) => finit(h, 'zoom.us')],
  ['calendly', (h) => finit(h, 'calendly.com')],
  ['hubspot', (h) => finit(h, 'hubspot.com')],
  ['trello', (h) => finit(h, 'trello.com')],
  ['asana', (h) => finit(h, 'asana.com')],
  ['figma', (h) => finit(h, 'figma.com')],
  ['dropbox', (h) => finit(h, 'dropbox.com')],
  ['whatsapp', (h) => finit(h, 'whatsapp.com')],
  ['sage', (h) => finit(h, 'sage.com')],
];

export function marqueDe(url: string): Marque | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const h = u.hostname.toLowerCase();
  const p = u.pathname.toLowerCase();
  const r = REGLES.find(([, regle]) => regle(h, p));
  return r ? MARQUES[r[0]] : null;
}
