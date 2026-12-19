/**
 * Portées du projet Google du Hub (ses trois clients : connexion, Mail Gateway GOOGLE_MAIL_*, intégrations INTEG_GOOGLE_* ; la
 * vérification porte sur le PROJET), telles qu'elles seront déclarées et justifiées devant Google (VER-289 : vérification
 * et CASA, dépôt du 08/01/2027 ; docs/VERIFICATION-GOOGLE.md). Une portée restreinte ou sensible de trop alourdit le dossier, une portée
 * demandée mais non déclarée affiche « application non validée ». Ajouter une portée = mettre à jour la liste ET le dossier.
 */
import { describe, expect, it } from 'vitest';

import { CANDIDATS, CONNECTEURS } from '@/lib/connecteurs/registre';
import { FOURNISSEURS } from '@/lib/fournisseurs/registre';
import { GMAIL_SEND_SCOPES } from '@/lib/mail/gmail-oauth';

const DECLAREES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/gmail.readonly', // restreinte : lire les mails dans le SaaS
  'https://www.googleapis.com/auth/gmail.send', // sensible : envoyer depuis le SaaS
  'https://www.googleapis.com/auth/calendar.events.readonly', // sensible : agenda (CRM, connecteur Agenda)
  'https://www.googleapis.com/auth/contacts.readonly', // sensible : contacts (CRM)
  'https://www.googleapis.com/auth/drive.file', // non sensible : fichiers ouverts avec Veridian (connecteur Drive)
].sort();

describe('portées du client Google', () => {
  it('le code ne demande que les portées déclarées au dossier de vérification', () => {
    const g = FOURNISSEURS.google;
    const fournisseur = [...g.base, ...Object.values(g.usages).flat()];
    const connecteurs = [...CONNECTEURS, ...CANDIDATS].filter((c) => c.preinscrit?.id === 'INTEG_GOOGLE_CLIENT_ID').flatMap((c) => (c.portee ?? '').split(' ').filter(Boolean));
    expect(Array.from(new Set([...fournisseur, ...connecteurs, ...GMAIL_SEND_SCOPES])).sort()).toEqual(DECLAREES);
  });
  it('aucune portée Drive restreinte ni Search Console', () => {
    expect(DECLAREES.some((p) => /drive\.(readonly|metadata)|auth\/drive$|webmasters/.test(p))).toBe(false);
  });
});
