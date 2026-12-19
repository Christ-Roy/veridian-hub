/**
 * POST /api/mail/gmail/envoyer (VER-296, docs/CONTRAT-MAIL.md §4.1) : l'app (Notifuse) envoie SON MIME depuis le Gmail relié d'une personne.
 * Compte de service plateforme `mail:envoi`. Corps : `{ hub_user_id, account_id, raw_mime_base64, idempotency_key (uuid), app_source }` :
 * `account_id` obligatoire (VER-297, plusieurs boîtes par personne), et la boîte doit être à elle.
 * Le Hub vérifie que l'expéditeur est l'adresse du compte et qu'il n'y a qu'un destinataire, applique le plafond journalier Gmail, journalise
 * destinataire et objet (jamais le corps), puis envoie par l'API Gmail. Le jeton Google ne sort pas du Hub.
 * 200 `{ message_id, sent_at, idempotent_replay }` · 404 `non_relie` · 412 `needs_reauth` · 422 `from_mismatch` | `un_seul_destinataire` |
 * `mime_illisible` · 413 `mime_trop_gros` · 429 `quota_gmail_journalier` `{ limite, envoyes }` · 503 `provider_unreachable`.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { lireMimeBrut, MimeRefuse } from '@/lib/mail/mime-brut';
import { MailDailyQuotaError, MailNeedsReauthError, MailProviderNotLinkedError, MailProviderUnreachableError, sendGmailAsUser } from '@/lib/mail/send-gmail';
import { MailAccountNotFoundError } from '@/lib/mail/select-account';
import { compteRelie, gardeServiceMail, personneDe } from '@/lib/mail/service-envoi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({
  hub_user_id: z.string().uuid(),
  account_id: z.string().min(1).max(64),
  raw_mime_base64: z.string().min(16),
  idempotency_key: z.string().uuid(),
  // VER-296 : le CRM est la vitrine du dossier Google ; Notifuse en complément.
  app_source: z.enum(['crm', 'notifuse', 'prospection']),
});

const non = (error: string, status: number, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...extra }, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(request: Request) {
  const g = await gardeServiceMail(request);
  if (!g.ok) return g.reponse;
  const p = Corps.safeParse(await request.json().catch(() => null));
  if (!p.success) return non('invalid_payload', 400, { issues: p.error.issues.map((i) => i.path.join('.')) });
  const personne = await personneDe(p.data.hub_user_id);
  const compte = personne ? await compteRelie(personne, p.data.account_id) : null;
  if (!personne || !compte) return non('non_relie', 404);
  if (compte.needs_reauth) return non('needs_reauth', 412);

  let entete;
  try {
    entete = lireMimeBrut(p.data.raw_mime_base64, compte.email);
  } catch (err) {
    if (err instanceof MimeRefuse) return non(err.code, err.code === 'mime_trop_gros' ? 413 : 422);
    throw err;
  }

  try {
    const r = await sendGmailAsUser(personne.id, {
      to: entete.destinataire,
      subject: entete.objet || '(sans objet)',
      body_text: '',
      rawMime: entete.mime,
      appSource: p.data.app_source,
      idempotencyKey: p.data.idempotency_key,
      mailAccountId: compte.account_id,
    });
    console.info(JSON.stringify({ tag: '[mail][envoi-app]', app: p.data.app_source, service: g.compte, replay: r.idempotentReplay ?? false }));
    return NextResponse.json({ message_id: r.messageId, sent_at: r.sentAt.toISOString(), idempotent_replay: r.idempotentReplay ?? false }, { headers: { 'cache-control': 'no-store' } });
  } catch (err) {
    if (err instanceof MailDailyQuotaError) return non('quota_gmail_journalier', 429, { limite: err.limite, envoyes: err.envoyes });
    if (err instanceof MailNeedsReauthError) return non('needs_reauth', 412);
    if (err instanceof MailProviderNotLinkedError || err instanceof MailAccountNotFoundError) return non('non_relie', 404);
    if (err instanceof MailProviderUnreachableError) return non('provider_unreachable', 503);
    throw err;
  }
}
