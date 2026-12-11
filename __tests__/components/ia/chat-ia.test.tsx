/** « Mon IA » : rendu des appels d'outils (états, arguments, résultat), moteur et modèle affichés, approbations. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const chat = vi.hoisted(() => ({
  messages: [] as unknown[],
  status: 'ready' as string,
  addToolApprovalResponse: vi.fn(),
  setMessages: vi.fn(),
  sendMessage: vi.fn(),
}));
vi.mock('@ai-sdk/react', () => ({
  useChat: () => ({
    messages: chat.messages,
    setMessages: chat.setMessages,
    sendMessage: chat.sendMessage,
    status: chat.status,
    addToolApprovalResponse: chat.addToolApprovalResponse,
  }),
}));

import { ChatIa } from '@/app/ia/chat/ChatIa';

const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }));
beforeEach(() => {
  chat.messages = [];
  chat.status = 'ready';
  chat.addToolApprovalResponse.mockReset();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

const abonnement = { type: 'abonnement' as const, libelle: 'Claude · votre abonnement' };
const cle = { type: 'cle' as const, fournisseur: 'anthropic' as const, libelle: 'Anthropic · clé API', modele: 'claude-sonnet-5-5', modeles: ['claude-sonnet-5-5'] };

function reponse(part: Record<string, unknown>) {
  return [{ id: 'm1', role: 'assistant', parts: [part] }];
}

describe('appels d outils', () => {
  it('montre le nom, les arguments et le résultat replié d un outil terminé', () => {
    chat.messages = reponse({
      type: 'dynamic-tool',
      toolName: 'executer_outil',
      toolCallId: 'tc1',
      state: 'output-available',
      input: { nom: 'crm.societe.lister', arguments: { ville: 'Lyon' } },
      output: '3 sociétés trouvées',
    });
    render(<ChatIa app="analytics" tenantId="t1" sessionId={null} moteur={abonnement} />);
    expect(screen.getByText('crm.societe.lister')).toBeInTheDocument();
    expect(screen.getByText('Terminé')).toBeInTheDocument();
    expect(screen.getByText(/"ville": "Lyon"/)).toBeInTheDocument();
    expect(screen.getByText('Résultat')).toBeInTheDocument();
    expect(screen.getByText('3 sociétés trouvées')).toBeInTheDocument();
  });

  it('affiche l état en cours sans résultat', () => {
    chat.messages = reponse({ type: 'tool-chercher_outils', toolCallId: 'tc2', state: 'input-available', input: { besoin: 'factures' } });
    render(<ChatIa app="analytics" tenantId="t1" sessionId={null} moteur={abonnement} />);
    expect(screen.getByText('chercher_outils')).toBeInTheDocument();
    expect(screen.getByText('En cours')).toBeInTheDocument();
    expect(screen.queryByText('Résultat')).not.toBeInTheDocument();
  });

  it("affiche l'erreur de l'outil", () => {
    chat.messages = reponse({ type: 'dynamic-tool', toolName: 'executer_outil', toolCallId: 'tc3', state: 'output-error', input: { nom: 'crm.note.creer' }, errorText: 'espace refusé' });
    render(<ChatIa app="analytics" tenantId="t1" sessionId={null} moteur={abonnement} />);
    expect(screen.getByText('crm.note.creer')).toBeInTheDocument();
    expect(screen.getByText('Erreur')).toBeInTheDocument();
    expect(screen.getByText('espace refusé')).toBeInTheDocument();
  });
});

describe('moteur et modèle', () => {
  it("affiche « Claude · votre abonnement » pour le moteur abonnement", () => {
    render(<ChatIa app="analytics" tenantId="t1" sessionId={null} moteur={abonnement} />);
    expect(screen.getByText('Claude · votre abonnement')).toBeInTheDocument();
  });

  it('affiche le fournisseur de la clé et son modèle', () => {
    render(<ChatIa app="analytics" tenantId="t1" sessionId={null} moteur={cle} />);
    expect(screen.getByText('Anthropic · clé API')).toBeInTheDocument();
    expect(screen.getByText('claude-sonnet-5-5')).toBeInTheDocument();
  });

  it('propose un sélecteur de modèle quand il y a le choix', () => {
    render(<ChatIa app="analytics" tenantId="t1" sessionId={null} moteur={{ ...cle, modeles: ['claude-sonnet-5-5', 'claude-opus-5'] }} />);
    expect(screen.getByRole('combobox', { name: 'Modèle' })).toHaveTextContent('claude-sonnet-5-5');
  });

  it("indique qu'aucun moteur n'est disponible", () => {
    render(<ChatIa app="analytics" tenantId="t1" sessionId={null} moteur={null} />);
    expect(screen.getByText('Moteur indisponible')).toBeInTheDocument();
  });
});

describe('autorisations', () => {
  const attente = {
    type: 'dynamic-tool',
    toolName: 'executer_outil',
    toolCallId: 'tc9',
    state: 'approval-requested',
    input: { nom: 'crm.note.creer', arguments: { titre: 'Relance' } },
    approval: { id: 'ap1' },
  };

  it('moteur à clé : Autoriser répond au SDK', () => {
    chat.messages = reponse(attente);
    render(<ChatIa app="analytics" tenantId="t1" sessionId={null} moteur={cle} />);
    expect(screen.getByRole('group', { name: 'Autorisation demandée' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Autoriser' }));
    expect(chat.addToolApprovalResponse).toHaveBeenCalledWith({ id: 'ap1', approved: true });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("moteur abonnement : Refuser part à l'atelier par le Hub et l'outil passe à Refusé", () => {
    chat.messages = reponse(attente);
    render(<ChatIa app="analytics" tenantId="t1" sessionId={null} moteur={abonnement} />);
    fireEvent.click(screen.getByRole('button', { name: 'Refuser' }));
    expect(fetchMock).toHaveBeenCalledWith('/api/ia/abonnement', expect.objectContaining({ method: 'POST' }));
    const corps = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body));
    expect(corps).toEqual({ action: 'approbation', id: 'ap1', ok: false });
    expect(screen.getByText('Refusé')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Autoriser' })).not.toBeInTheDocument();
  });
});
