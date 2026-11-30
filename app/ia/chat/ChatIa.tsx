'use client';

// Assistant Veridian : la fenêtre de chat commune à toutes les apps (docs/MON-IA.md). Toute écriture
// s'affiche ici avec son outil et ses paramètres, et ne part qu'après « Autoriser ».
// En premier : zod doit être réglé sans eval avant que le SDK `ai` construise ses schémas (lib/zod-sans-eval.ts).
import '@/lib/zod-sans-eval';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from 'ai';
import { useEffect, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Conversation, ConversationEmptyState } from '@/components/ai-elements/conversation';
import { Message, MessageContent, Response } from '@/components/ai-elements/message';
import { Loader } from '@/components/ai-elements/loader';
import { ModelSelector, PromptInput } from '@/components/ai-elements/prompt-input';
import { Tool, type EtatOutil } from '@/components/ai-elements/tool';
import { nomEtArguments } from '@/lib/ia/outils-affichage';
import type { MoteurAffiche } from '@/lib/ia/modeles-chat';

type Props = { app: string; tenantId: string; sessionId: string | null; moteur: MoteurAffiche | null };

/** Une partie d'appel d'outil telle que le SDK la rend (`tool-<nom>` ou `dynamic-tool`). */
type PartieOutil = { type: string; toolName?: string; state: EtatOutil; input?: unknown; output?: unknown; errorText?: string; approval?: { id: string } };

/** L'origine de l'app hôte, si c'est une app Veridian ; jamais une origine quelconque. */
function origineHote(): string | null {
  try {
    const o = new URL(document.referrer).origin;
    return /^https:\/\/([a-z0-9-]+\.)*app\.veridian\.site$/.test(o) ? o : null;
  } catch {
    return null;
  }
}

/** Dernière conversation de cet espace, gardée dans le navigateur quand l'app hôte ne la rend pas. */
function cleMemoire(app: string, espace: string) {
  return `veridian-ia:${app}:${espace}`;
}
function lireMemoire(cle: string): string | null {
  try {
    return window.localStorage.getItem(cle);
  } catch {
    return null;
  }
}
function ecrireMemoire(cle: string, v: string | null) {
  try {
    if (v) window.localStorage.setItem(cle, v);
    else window.localStorage.removeItem(cle);
  } catch {
    /* stockage refusé : la conversation ne sera simplement pas reprise */
  }
}

const MESSAGES_ERREUR: Record<string, string> = {
  chat_desactive: "Vous avez éteint l'assistant pour cette app. Rallumez-le dans votre espace Veridian, rubrique Assistants IA.",
  pas_de_branchement: "Aucun moteur n'est plus branché à votre compte : rechargez la fenêtre. Votre IA reliée, elle, travaille depuis son propre écran.",
  plafond: 'Trop de questions en peu de temps : réessayez dans un instant.',
  session_inconnue: 'Cette conversation ne peut pas être reprise ici.',
  abonnement_ferme: "L'abonnement Claude n'est pas ouvert pour cet espace.",
};

export function ChatIa({ app, tenantId, sessionId: donnee, moteur }: Props) {
  const memoire = cleMemoire(app, tenantId);
  const [sessionId, setSessionId] = useState<string | null>(donnee);
  const session = useRef<string | null>(donnee);
  // Modèle choisi dans la fenêtre (moteur à clé seulement) : envoyé à chaque question, validé par le Hub.
  const modeleDefaut = moteur?.type === 'cle' ? moteur.modele : '';
  const [modele, setModele] = useState(modeleDefaut);
  const modeleRef = useRef(modeleDefaut);
  useEffect(() => {
    if (!donnee) {
      const m = lireMemoire(memoire);
      if (m) {
        session.current = m;
        setSessionId(m);
      }
    }
  }, [donnee, memoire]);
  const [texte, setTexte] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  // Réponses données aux autorisations, par identifiant (abonnement : carte d'outil ou data-approbation).
  const [decisions, setDecisions] = useState<Record<string, boolean>>({});

  const { messages, setMessages, sendMessage, status, addToolApprovalResponse } = useChat({
    transport: new DefaultChatTransport({
      api: '/api/ia/chat',
      body: () => ({ app, tenantId, sessionId: session.current, modele: modeleRef.current || undefined }),
    }),
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    onError: (e) => {
      const code = (() => {
        try {
          return (JSON.parse(e.message) as { error?: string }).error;
        } catch {
          return undefined;
        }
      })();
      setErreur((code && MESSAGES_ERREUR[code]) || "L'assistant n'a pas pu répondre. Réessayez.");
    },
  });

  // Fil existant : relu dans l'app, par le Hub.
  useEffect(() => {
    if (!sessionId) return;
    const q = new URLSearchParams({ app, session: sessionId, tenant: tenantId });
    fetch(`/api/ia/fil?${q}`)
      .then((r) => (r.ok ? r.json() : { messages: [] }))
      .then((j: { messages?: UIMessage[] }) => setMessages(j.messages ?? []))
      .catch(() => undefined);
  }, [app, tenantId, sessionId, setMessages]);

  // L'identifiant de session vient du Hub (métadonnée du premier message) ; l'app hôte le garde pour
  // rouvrir le fil.
  useEffect(() => {
    for (const m of messages) {
      const id = (m.metadata as { sessionId?: string } | undefined)?.sessionId;
      if (id && id !== session.current) {
        session.current = id;
        ecrireMemoire(memoire, id);
        // Seulement vers l'app hôte, jamais vers une origine quelconque.
        const hote = origineHote();
        if (hote) window.parent?.postMessage({ type: 'veridian-ia-session', sessionId: id }, hote);
      }
    }
  }, [messages, memoire]);

  function nouvelleConversation() {
    session.current = null;
    ecrireMemoire(memoire, null);
    setSessionId(null);
    setMessages([]);
    setErreur(null);
  }

  const occupe = status === 'submitted' || status === 'streaming';

  // Moteur abonnement : la réponse repart à l'atelier par le Hub, pendant que le tour attend. Moteur à clé : elle
  // repart au SDK, qui reprend le tour.
  async function repondre(id: string, ok: boolean) {
    setDecisions((d) => ({ ...d, [id]: ok }));
    if (moteur?.type === 'abonnement') {
      await fetch('/api/ia/abonnement', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'approbation', id, ok }) });
      return;
    }
    addToolApprovalResponse({ id, approved: ok });
  }

  const pied = !moteur ? (
    <span>Moteur indisponible</span>
  ) : moteur.type === 'abonnement' ? (
    <span className="truncate">{moteur.libelle}</span>
  ) : (
    <span className="flex min-w-0 items-center gap-2">
      <span className="truncate">{moteur.libelle}</span>
      <ModelSelector
        valeur={modele || moteur.modele}
        options={moteur.modeles}
        onChange={(v) => {
          modeleRef.current = v;
          setModele(v);
        }}
      />
    </span>
  );

  function rendrePartie(p: UIMessage['parts'][number], i: number) {
    if (p.type === 'text') return <Response key={i}>{p.text}</Response>;
    if (p.type === 'data-approbation') {
      const d = (p as unknown as { data: { id: string; outil: string; arguments: unknown } }).data;
      const r = decisions[d.id];
      const etat: EtatOutil = r === undefined ? 'approval-requested' : r ? 'approval-responded' : 'output-denied';
      const { nom, arguments: args } = nomEtArguments(d.outil, d.arguments);
      return (
        <Tool
          key={i}
          nom={nom}
          etat={etat}
          entree={args}
          onAutoriser={r === undefined ? () => void repondre(d.id, true) : undefined}
          onRefuser={r === undefined ? () => void repondre(d.id, false) : undefined}
        />
      );
    }
    if (p.type === 'dynamic-tool' || p.type.startsWith('tool-')) {
      const t = p as unknown as PartieOutil;
      const brut = p.type === 'dynamic-tool' ? (t.toolName ?? 'outil') : p.type.slice('tool-'.length);
      const { nom, arguments: args } = nomEtArguments(brut, t.input);
      const decide = t.approval ? decisions[t.approval.id] : undefined;
      const attend = t.state === 'approval-requested' && t.approval && decide === undefined;
      const etat: EtatOutil = t.state === 'approval-requested' && decide !== undefined ? (decide ? 'approval-responded' : 'output-denied') : t.state;
      return (
        <Tool
          key={i}
          nom={nom}
          etat={etat}
          entree={args}
          sortie={t.output}
          erreur={t.errorText}
          onAutoriser={attend && t.approval ? () => void repondre(t.approval!.id, true) : undefined}
          onRefuser={attend && t.approval ? () => void repondre(t.approval!.id, false) : undefined}
        />
      );
    }
    return null;
  }

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex items-center justify-between border-b border-border px-4 py-2 text-sm font-medium">
        <span>Assistant Veridian</span>
        {messages.length > 0 && (
          <Button size="sm" variant="ghost" onClick={nouvelleConversation} disabled={occupe}>
            Nouvelle conversation
          </Button>
        )}
      </header>
      <Conversation>
        {messages.length === 0 && <ConversationEmptyState>Posez une question sur vos données.</ConversationEmptyState>}
        {messages.map((m) => (
          <Message key={m.id} from={m.role === 'user' ? 'user' : 'assistant'}>
            <MessageContent from={m.role === 'user' ? 'user' : 'assistant'}>
              <div className="space-y-2">{m.parts.map((p, i) => rendrePartie(p, i))}</div>
            </MessageContent>
          </Message>
        ))}
        {occupe && <Loader />}
        {erreur && (
          <p role="alert" className="text-destructive">
            {erreur}
          </p>
        )}
      </Conversation>
      <PromptInput
        valeur={texte}
        onValeur={setTexte}
        occupe={occupe}
        pied={pied}
        onSubmit={() => {
          setErreur(null);
          void sendMessage({ text: texte.trim() });
          setTexte('');
        }}
      />
    </div>
  );
}
