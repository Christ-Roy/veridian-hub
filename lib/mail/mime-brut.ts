/**
 * MIME brut fourni par une app (Notifuse, VER-296) : elle garde la main sur ses en-têtes (List-Unsubscribe, Message-ID, fil des relances), le
 * Hub l'envoie tel quel par l'API Gmail. Le Hub ne lit que l'en-tête : l'expéditeur (qui doit être l'adresse du compte Gmail relié, jamais
 * une autre), le destinataire unique (une campagne part message par message : le plafond Google se compte par destinataire) et l'objet, pour
 * le journal. Le corps n'est ni lu ni gardé.
 */
export class MimeRefuse extends Error {
  constructor(public code: 'mime_illisible' | 'from_mismatch' | 'un_seul_destinataire' | 'mime_trop_gros') {
    super(code);
    this.name = 'MimeRefuse';
  }
}

export const MIME_MAX_OCTETS = 25 * 1024 * 1024; // limite de Gmail pour un message, pièces jointes comprises

export type EnTeteMime = { mime: string; destinataire: string; objet: string };

const adresses = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((x) => (x.match(/<([^>]+)>/)?.[1] ?? x).trim().toLowerCase())
    .filter((x) => x.includes('@'));

/** Décode le base64 (standard ou url) et vérifie l'en-tête. `expediteur` : l'adresse du compte Gmail relié. */
export function lireMimeBrut(base64: string, expediteur: string): EnTeteMime {
  if (base64.length > (MIME_MAX_OCTETS * 4) / 3 + 4) throw new MimeRefuse('mime_trop_gros');
  const mime = Buffer.from(base64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  const fin = mime.search(/\r?\n\r?\n/);
  if (fin <= 0) throw new MimeRefuse('mime_illisible');
  const champs = new Map<string, string>();
  for (const ligne of mime.slice(0, fin).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = ligne.indexOf(':');
    if (i <= 0) continue;
    const nom = ligne.slice(0, i).trim().toLowerCase();
    if (!champs.has(nom)) champs.set(nom, ligne.slice(i + 1).trim());
  }
  const de = adresses(champs.get('from'));
  if (de.length !== 1 || de[0] !== expediteur.trim().toLowerCase()) throw new MimeRefuse('from_mismatch');
  const pour = [...adresses(champs.get('to')), ...adresses(champs.get('cc')), ...adresses(champs.get('bcc'))];
  if (pour.length !== 1) throw new MimeRefuse('un_seul_destinataire');
  return { mime, destinataire: pour[0], objet: (champs.get('subject') ?? '').slice(0, 998) };
}
