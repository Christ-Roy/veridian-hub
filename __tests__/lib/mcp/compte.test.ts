/**
 * Outils de COMPTE, de COFFRE et d'IA ouverts à la porte MCP (lib/mcp/outils-hub/compte.ts, 15/12). Chaque outil appelle la même
 * fonction de lib/ que sa route d'écran, avec les mêmes droits. Épreuves : droits, refus, et aucun secret dans une réponse.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { viderCache } from '@/lib/mcp/catalogue';
import type { Appelant } from '@/lib/mcp/oauth';
import { traiter } from '@/lib/mcp/porte';

import { fausseBase, type FausseBase } from './fausse-base';

const { lister, auditer, supprimer, envoyerEssaiGmail, diffuserNom, liaisonsDe } = vi.hoisted(() => ({
  lister: vi.fn(),
  auditer: vi.fn(),
  supprimer: vi.fn(),
  envoyerEssaiGmail: vi.fn(),
  diffuserNom: vi.fn(),
  liaisonsDe: vi.fn(),
}));

vi.mock('@/lib/coffre/magasin-prisma', () => ({ portsParDefaut: () => ({}) }));
vi.mock('@/lib/coffre/service', async (orig) => ({ ...(await orig<typeof import('@/lib/coffre/service')>()), lister, auditer, supprimer }));
vi.mock('@/lib/mail/essai-gmail', () => ({ envoyerEssaiGmail }));
vi.mock('@/lib/account/nom', () => ({ diffuserNom }));
vi.mock('@/lib/federation/liaison', async (orig) => ({ ...(await orig<typeof import('@/lib/federation/liaison')>()), liaisonsDe }));

const HUB_USER = '11111111-2222-3333-4444-555555555555';
const TENANT = '99999999-8888-4777-8666-555555555555';
const SECRET_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const QUI: Appelant = { hubUserId: HUB_USER, clientId: 'mcpc_test', scope: 'veridian', email: 'client@exemple.fr', name: 'Client', userId: 'u1', preuve: { par: 'jeton', orgs: [] } };
const SERVICE: Appelant = { ...QUI, service: { id: 'svc-1', scopes: ['apps:lecture:hub'] } } as unknown as Appelant;

let db: FausseBase & Record<string, unknown>;

beforeEach(async () => {
  viderCache();
  vi.clearAllMocks();
  db = fausseBase() as FausseBase & Record<string, unknown>;
  await db.user.create({ data: { id: 'u1', email: 'client@exemple.fr', name: 'Client', emailVerified: new Date(), supabaseUserId: HUB_USER } });
  await db.tenant.create({ data: { id: TENANT, userId: HUB_USER, name: 'Mon espace', slug: 'mon-espace', status: 'active', notifusePlan: 'free', prospectionPlan: 'freemium', createdAt: new Date() } });
  await db.tenantMember.create({ data: { tenantId: TENANT, userId: HUB_USER, role: 'owner' } });
  db.userEmail = { findMany: async () => [{ email: 'autre@exemple.fr' }] };
  db.account = { findMany: async () => [{ id: 'acc-1', provider: 'google', providerAccountId: 'g-1', type: 'oauth', access_token: 'JETON-ACCES-SECRET', refresh_token: 'JETON-RAFRAICHISSEMENT-SECRET' }] };
  db.iaBranchement = { findMany: async () => [{ hubUserId: HUB_USER, fournisseur: 'anthropic', modele: 'claude', cleFin: '4f2a', moteur: 'api', updatedAt: new Date(), cleScellee: 'coffre:v3.SECRET-IA' }] };
  db.auditLog = { create: async () => ({}) };
  lister.mockResolvedValue([{ id: SECRET_ID, nom: 'cle-crm', genre: 'cle-api', app: 'crm', fin: '9z8y', valeur: 'VALEUR-SECRETE-DU-COFFRE' }]);
  auditer.mockResolvedValue([{ quand: '2026-12-15T10:00:00Z', qui: HUB_USER, action: 'lecture', nom: 'cle-crm' }]);
  supprimer.mockResolvedValue(true);
  envoyerEssaiGmail.mockResolvedValue({ messageId: 'gm-1', sentAt: new Date('2026-12-15T10:00:00Z') });
  liaisonsDe.mockResolvedValue([{ tenantId: TENANT, fournisseur: 'oidc', defini: true }]);
});

afterEach(() => vi.restoreAllMocks());

/** Appel d'un outil par la porte : `espace` va au niveau de executer_outil, les paramètres dans `arguments`. */
const appel = (outil: string, args: Record<string, unknown> = {}, qui: Appelant = QUI) => {
  const { espace, ...parametres } = args as { espace?: string } & Record<string, unknown>;
  return traiter(db as never, qui, {
    jsonrpc: '2.0',
    id: 7,
    method: 'tools/call',
    params: { name: 'executer_outil', arguments: { nom: outil, arguments: parametres, ...(espace ? { espace } : {}) } },
  });
};
const texte = (r: any) => String(r.result.content[0].text);
const json = (r: any) => JSON.parse(texte(r));

describe('outils de compte : la lecture rend ce que rend la route d\'écran, sans secret', () => {
  it('hub.adresses_lister : principale, prouvée et secondaires, sans jeton', async () => {
    const r = await appel('hub.adresses_lister');
    expect(r.result.isError).toBeFalsy();
    expect(json(r)).toMatchObject({ principale: 'client@exemple.fr', principale_prouvee: true, secondaires: ['autre@exemple.fr'] });
  });

  it('hub.federation_lister : les liaisons du fournisseur de l\'organisation, lues par la même fonction que la route', async () => {
    const r = await appel('hub.federation_lister');
    expect(json(r)).toEqual({ liaisons: [{ tenantId: TENANT, fournisseur: 'oidc', defini: true }] });
    expect(liaisonsDe).toHaveBeenCalledTimes(1);
  });

  it('hub.methodes_connexion : fournisseurs reliés, aucun jeton d\'accès ni de rafraîchissement', async () => {
    const r = await appel('hub.methodes_connexion');
    expect(texte(r)).not.toContain('JETON-');
    expect(json(r)).toEqual({ fournisseurs: [{ id: 'acc-1', provider: 'google', providerAccountId: 'g-1', type: 'oauth' }] });
  });

  it('hub.ia_branchements : l\'IA branchée, jamais sa clé ni son chiffré', async () => {
    const r = await appel('hub.ia_branchements');
    expect(texte(r)).not.toContain('SECRET-IA');
    expect(json(r).branchements).toEqual([expect.objectContaining({ fournisseur: 'anthropic', cleFin: '4f2a' })]);
  });

  it('un compte de service ne lit pas les adresses d\'une personne', async () => {
    // Le catalogue ne donne aucun outil du Hub à un compte de service : l'outil n'existe pas pour lui, rien n'est lu.
    const r = await appel('hub.adresses_lister', {}, SERVICE);
    expect(r.result.isError).toBe(true);
    expect(texte(r)).not.toContain('principale');
  });
});

describe('hub.coffre_lister et hub.coffre_journal : même fonction que l\'écran, espace obligatoire, jamais de valeur', () => {
  it('liste les secrets de l\'espace sans la valeur', async () => {
    const r = await appel('hub.coffre_lister', { espace: 'mon-espace' });
    expect(lister).toHaveBeenCalledWith(expect.anything(), TENANT, HUB_USER);
    expect(texte(r)).not.toContain('VALEUR-SECRETE');
    expect(json(r).secrets[0]).toMatchObject({ nom: 'cle-crm', fin: '9z8y' });
  });

  it('sans espace choisi et avec plusieurs espaces : refus, rien n\'est lu', async () => {
    await db.tenant.create({ data: { id: '99999999-8888-4777-8666-000000000002', userId: HUB_USER, name: 'Deux', slug: 'deux', status: 'active', notifusePlan: 'free', prospectionPlan: 'freemium', createdAt: new Date() } });
    await db.tenantMember.create({ data: { tenantId: '99999999-8888-4777-8666-000000000002', userId: HUB_USER, role: 'owner' } });
    const r = await appel('hub.coffre_lister');
    expect(r.result.isError).toBe(true);
    expect(lister).not.toHaveBeenCalled();
  });

  it('le journal passe la limite, sans valeur, et le refus du jeton (non propriétaire) remonte tel quel', async () => {
    const { ErreurCoffre } = await import('@/lib/coffre/service');
    const ok = await appel('hub.coffre_journal', { espace: 'mon-espace', limite: 20 });
    expect(auditer).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tenantId: TENANT, hubUserId: HUB_USER, limite: 20 }));
    expect(texte(ok)).not.toContain('VALEUR');
    auditer.mockRejectedValueOnce(new ErreurCoffre('role_insuffisant', 403));
    const ko = await appel('hub.coffre_journal', { espace: 'mon-espace' });
    expect(ko.result.isError).toBe(true);
    expect(texte(ko)).toContain('role_insuffisant');
  });
});

describe('hub.coffre_retirer : un identifiant, jamais une valeur', () => {
  it('le schéma n\'accepte aucun champ de valeur', async () => {
    const r: any = await traiter(db as never, QUI, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const outil = (await traiter(db as never, QUI, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'decrire_outil', arguments: { nom: 'hub.coffre_retirer' } } })) as any;
    const d = json(outil);
    expect(Object.keys(d.parametres.properties)).toEqual(expect.arrayContaining(['id']));
    expect(Object.keys(d.parametres.properties)).not.toEqual(expect.arrayContaining(['valeur']));
    expect(d.annotations).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false });
    expect(r).toBeDefined();
  });

  it('retire le secret désigné dans l\'espace', async () => {
    const r = await appel('hub.coffre_retirer', { espace: 'mon-espace', id: SECRET_ID });
    expect(supprimer).toHaveBeenCalledWith(expect.anything(), { tenantId: TENANT, hubUserId: HUB_USER, id: SECRET_ID });
    expect(json(r)).toEqual({ supprime: true });
  });

  it('un identifiant mal formé est refusé avant tout appel au coffre', async () => {
    const r = await appel('hub.coffre_retirer', { espace: 'mon-espace', id: 'pas-un-uuid' });
    expect(r.result.isError).toBe(true);
    expect(supprimer).not.toHaveBeenCalled();
  });
});

describe('hub.nom_modifier : le nom seulement, l\'adresse reste à l\'écran', () => {
  it('change le nom et diffuse aux apps comme la route', async () => {
    const r = await appel('hub.nom_modifier', { nom: 'Robert Brunon' });
    expect(r.result.isError).toBeFalsy();
    expect(db.user.lignes[0].name).toBe('Robert Brunon');
    expect(diffuserNom).toHaveBeenCalledWith(HUB_USER, 'Robert Brunon');
  });

  it('une adresse n\'est jamais changée par cet outil, et rien n\'est écrit', async () => {
    const r = await appel('hub.nom_modifier', { nom: 'Robert', email: 'nouvelle@exemple.fr' });
    expect(r.result.isError).toBe(true);
    expect(texte(r)).toContain('écran');
    expect(db.user.lignes[0].email).toBe('client@exemple.fr');
    expect(diffuserNom).not.toHaveBeenCalled();
  });

  it('un compte de service ne change pas le nom d\'une personne', async () => {
    const r = await appel('hub.nom_modifier', { nom: 'Intrus' }, SERVICE);
    expect(r.result.isError).toBe(true);
    expect(db.user.lignes[0].name).toBe('Client');
  });
});

describe('hub.gmail_essai : le mail d\'essai part à l\'adresse de la personne, par la même fonction', () => {
  it('envoie et rend l\'identifiant du message', async () => {
    const r = await appel('hub.gmail_essai');
    expect(envoyerEssaiGmail).toHaveBeenCalledWith('u1', 'client@exemple.fr');
    expect(json(r)).toEqual({ ok: true, message_id: 'gm-1', sent_at: '2026-12-15T10:00:00.000Z' });
  });

  it('une Gmail à reconnecter : refus lisible, pas de détail brut', async () => {
    const { MailNeedsReauthError } = await import('@/lib/mail/send-gmail');
    envoyerEssaiGmail.mockRejectedValueOnce(new MailNeedsReauthError('jeton expiré : abc'));
    const r = await appel('hub.gmail_essai');
    expect(r.result.isError).toBe(true);
    expect(texte(r)).toContain('needs_reauth');
    expect(texte(r)).not.toContain('abc');
  });

  it('un compte de service n\'envoie pas au nom d\'une personne', async () => {
    const r = await appel('hub.gmail_essai', {}, SERVICE);
    expect(r.result.isError).toBe(true);
    expect(envoyerEssaiGmail).not.toHaveBeenCalled();
  });
});

describe('porte : chaque outil de compte est joignable et annoté', () => {
  it('chercher_outils les trouve, avec leurs annotations exactes quand on les décrit', async () => {
    const r: any = await traiter(db as never, QUI, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'chercher_outils', arguments: { besoin: 'coffre', app: 'hub', tous: true } } });
    const noms = json(r).outils.map((o: { nom: string }) => o.nom);
    expect(noms).toEqual(expect.arrayContaining(['hub.coffre_lister', 'hub.coffre_retirer', 'hub.coffre_journal']));
    expect(json(r).outils.find((o: { nom: string }) => o.nom === 'hub.coffre_lister').annotations).toEqual({ readOnlyHint: true, destructiveHint: false, openWorldHint: false });
  });
});
