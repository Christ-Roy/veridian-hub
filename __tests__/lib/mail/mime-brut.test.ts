/** MIME brut de Notifuse (VER-296) : seul l'expéditeur du compte relié, un seul destinataire, l'objet au journal. */
import { describe, expect, it } from 'vitest';

import { lireMimeBrut, MimeRefuse } from '@/lib/mail/mime-brut';

const b64 = (s: string, url = false) => Buffer.from(s).toString(url ? 'base64url' : 'base64');
const mime = (entete: string) => `${entete}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain\r\n\r\nBonjour`;

describe('lireMimeBrut', () => {
  it('accepte le MIME de l\'adresse reliée, vers un seul destinataire ; base64 et base64url', () => {
    const m = mime('From: Alice <Alice@Exemple.fr>\r\nTo: bob@client.fr\r\nSubject: Relance\r\n devis');
    for (const url of [false, true]) expect(lireMimeBrut(b64(m, url), 'alice@exemple.fr')).toMatchObject({ destinataire: 'bob@client.fr', objet: 'Relance devis' });
  });
  it('refuse un autre expéditeur que le compte relié', () => {
    expect(() => lireMimeBrut(b64(mime('From: pirate@ailleurs.fr\r\nTo: bob@client.fr')), 'alice@exemple.fr')).toThrow(new MimeRefuse('from_mismatch'));
  });
  it('refuse plusieurs destinataires, même cachés en Cci', () => {
    expect(() => lireMimeBrut(b64(mime('From: alice@exemple.fr\r\nTo: bob@client.fr\r\nBcc: c@d.fr')), 'alice@exemple.fr')).toThrow(new MimeRefuse('un_seul_destinataire'));
  });
  it('refuse un message sans en-tête', () => {
    expect(() => lireMimeBrut(b64('pas de mime'), 'alice@exemple.fr')).toThrow(new MimeRefuse('mime_illisible'));
  });
});
