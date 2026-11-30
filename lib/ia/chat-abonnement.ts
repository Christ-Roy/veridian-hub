/**
 * Un tour du moteur `claude-code-abonnement` : la question part à l'atelier, son flux (texte, outils,
 * approbations, fin) revient au format de la fenêtre de chat (UI message stream du Vercel AI SDK). Le fil part
 * dans l'app ; le Hub n'en garde que l'audit.
 */
import { createUIMessageStream, createUIMessageStreamResponse, generateId, type UIMessage } from 'ai';

import { writeAuditLog } from '@/lib/admin/audit-log';
import { prisma } from '@/lib/prisma';

import { appelerAtelier } from './atelier';
import { messageEspacePlein } from './atelier-plafond';
import { ecrireFil } from './fils';
import { empreinteSession } from '@/lib/ia/empreinte-session';
import { nomAffiche } from '@/lib/ia/outils-affichage';

type Evenement =
  | { type: 'texte'; delta: string }
  | { type: 'outil'; id?: string; nom: string; arguments?: unknown }
  | { type: 'outil_resultat'; id?: string; texte?: string; erreur?: boolean }
  | { type: 'approbation'; id: string; outil_id?: string | null; outil: string; arguments: unknown }
  | { type: 'outil_app'; id: string; nom: string; arguments?: unknown }
  | { type: 'attente'; ids?: string[] }
  | { type: 'fin'; etat?: string; jetons?: number }
  | { type: 'erreur'; code: string; utilise_mo?: number; quota_mo?: number };

export async function* lireEvenements(corps: ReadableStream<Uint8Array>): AsyncGenerator<Evenement> {
  const lecteur = corps.getReader();
  const dec = new TextDecoder();
  let reste = '';
  for (;;) {
    const { value, done } = await lecteur.read();
    if (done) break;
    reste += dec.decode(value, { stream: true });
    let i;
    while ((i = reste.indexOf('\n')) >= 0) {
      const ligne = reste.slice(0, i).trim();
      reste = reste.slice(i + 1);
      if (ligne) {
        try {
          yield JSON.parse(ligne) as Evenement;
        } catch {
          /* ligne illisible ignorée */
        }
      }
    }
  }
}

function derniereQuestion(messages: UIMessage[]): string {
  const m = [...messages].reverse().find((x) => x.role === 'user');
  return (m?.parts ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
}

export function tourAbonnement(o: {
  app: string;
  email: string;
  hubUserId: string;
  tenantId: string;
  sessionId: string;
  nouvelle: boolean;
  messages: UIMessage[];
}): Response {
  const question = derniereQuestion(o.messages);
  const stream = createUIMessageStream({
    originalMessages: o.messages,
    execute: async ({ writer }) => {
      writer.write({ type: 'start', messageMetadata: { sessionId: o.sessionId } });
      const r = await appelerAtelier('/tour', { hubUserId: o.hubUserId, tenantId: o.tenantId, sessionId: o.sessionId, nouvelle: o.nouvelle, message: question }, { tenantId: o.tenantId }).catch(() => null);
      if (!r?.ok || !r.body) {
        writer.write({ type: 'error', errorText: 'atelier_injoignable' });
        return;
      }
      const idTexte = generateId();
      let ouvert = false;
      let outils = 0;
      let jetons: number | null = null;
      // Appels d'outils encore sans résultat : clos à la fin du tour (un atelier ancien ne rend pas de résultat).
      const enCours = new Set<string>();
      let anonymes = 0;
      for await (const e of lireEvenements(r.body)) {
        if (e.type === 'texte') {
          if (!ouvert) writer.write({ type: 'text-start', id: idTexte });
          ouvert = true;
          writer.write({ type: 'text-delta', id: idTexte, delta: e.delta });
        } else if (e.type === 'outil') {
          outils += 1;
          const id = e.id ?? `outil-${++anonymes}`;
          enCours.add(id);
          writer.write({
            type: 'tool-input-available',
            toolCallId: id,
            toolName: nomAffiche(e.nom),
            input: e.arguments ?? {},
            dynamic: true,
          });
        } else if (e.type === 'outil_resultat') {
          if (!e.id || !enCours.has(e.id)) continue;
          enCours.delete(e.id);
          if (e.erreur) writer.write({ type: 'tool-output-error', toolCallId: e.id, errorText: e.texte || 'erreur', dynamic: true });
          else writer.write({ type: 'tool-output-available', toolCallId: e.id, output: e.texte ?? '', dynamic: true });
        } else if (e.type === 'approbation') {
          // L'approbation se lit sur l'appel qu'elle concerne (carte de l'outil) ; sans lui, une carte à part.
          if (e.outil_id && enCours.has(e.outil_id)) writer.write({ type: 'tool-approval-request', approvalId: e.id, toolCallId: e.outil_id });
          else writer.write({ type: 'data-approbation', id: e.id, data: { id: e.id, outil: e.outil, arguments: e.arguments } });
        } else if (e.type === 'erreur') {
          // L'espace plein se dit en clair (taille, limite de l'offre, quoi faire), jamais une erreur muette.
          writer.write({ type: 'error', errorText: e.code === 'espace_plein' ? messageEspacePlein(e.utilise_mo, e.quota_mo) : e.code });
        } else if (e.type === 'fin') {
          jetons = e.jetons ?? null;
        }
      }
      for (const id of Array.from(enCours)) writer.write({ type: 'tool-output-available', toolCallId: id, output: null, dynamic: true });
      if (ouvert) writer.write({ type: 'text-end', id: idTexte });
      writer.write({ type: 'finish' });
      await writeAuditLog(prisma, {
        action: 'ia.reponse',
        actor: o.email,
        targetType: 'ia_chat',
        targetId: o.hubUserId,
        payload: { app: o.app, tenant_id: o.tenantId, session: empreinteSession(o.sessionId), moteur: 'claude-code-abonnement', outils, jetons },
      });
    },
    onEnd: async ({ messages }) => {
      await ecrireFil(o.app, { sessionId: o.sessionId, hubUserId: o.hubUserId, tenantId: o.tenantId, messages });
    },
  });
  return createUIMessageStreamResponse({ stream });
}
