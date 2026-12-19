/**
 * Mail d'essai envoyé par Gmail à l'adresse de la personne (15/12). Même envoi pour l'écran des réglages mail
 * (app/api/gmail/test-send) et pour la porte MCP (hub.gmail_essai) : le texte et l'idempotence vivent ici, une seule fois.
 */
import { randomUUID } from 'node:crypto';

import { sendGmailAsUser, type SendGmailResult } from '@/lib/mail/send-gmail';

export async function envoyerEssaiGmail(userId: string, email: string): Promise<SendGmailResult> {
  return sendGmailAsUser(userId, {
    to: email,
    subject: 'Test Veridian Mail Gateway',
    body_text:
      'Hello,\n\nThis is a test email sent via the Veridian Mail Gateway ' +
      '(Hub → Gmail API) using your own Gmail account.\n\n' +
      'If you received this, your Gmail connection is working correctly.\n\n' +
      '— Veridian',
    body_html: `
<!DOCTYPE html>
<html>
  <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
    <h2 style="color: #0f172a;">Test Veridian Mail Gateway</h2>
    <p style="color: #475569;">Hello,</p>
    <p style="color: #475569;">
      This is a test email sent via the <strong>Veridian Mail Gateway</strong>
      (Hub → Gmail API) using your own Gmail account.
    </p>
    <p style="color: #475569;">
      If you received this, your Gmail connection is working correctly.
    </p>
    <p style="color: #94a3b8; font-size: 13px;">— Veridian</p>
  </body>
</html>`.trim(),
    appSource: 'hub-test',
    idempotencyKey: randomUUID(),
  });
}
