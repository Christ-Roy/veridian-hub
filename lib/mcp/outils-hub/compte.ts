/**
 * Outils de COMPTE, de COFFRE et d'IA du Hub, ouverts à la porte MCP (15/12, ordre de Robert : les agents IA des clients font le
 * plus de choses possible, scopé par personne avec ses droits). Chaque outil appelle LA MÊME fonction de lib/ que sa route d'écran,
 * avec les mêmes droits. Ce qui n'a pas de preuve récente côté porte, ou qui fait entrer une valeur secrète dans l'IA, reste à
 * l'écran (commandes `ecran` de cli/exemptions.tsv, motif dans docs/API.md). Un compte de service n'use d'aucun de ces outils.
 */
import { adressesProuvees } from '@/lib/adresses';
import { normaliserEmail } from '@/lib/auth/email-normalize';
import { diffuserNom } from '@/lib/account/nom';
import { CoffreIndisponible } from '@/lib/coffre/chiffre';
import { portsParDefaut } from '@/lib/coffre/magasin-prisma';
import { auditer, ErreurCoffre, lister, supprimer } from '@/lib/coffre/service';
import { branchementsDe } from '@/lib/ia/branchements';
import { liaisonsDe } from '@/lib/federation/liaison';
import { envoyerEssaiGmail } from '@/lib/mail/essai-gmail';
import { MailNeedsReauthError, MailProviderNotLinkedError, MailProviderUnreachableError } from '@/lib/mail/send-gmail';

import type { Outil } from '../catalogue';
import { AppInjoignable } from '../client-app';
import type { DbPorte } from '../porte';
import type { Appelant } from '../oauth';
import type { Contenu } from '../programme';

/** La base de la porte : ces outils n'en lisent que des tables (user, userEmail, account, iaBranchement, tenantIdp, tenantMember…). */
type DbCompte = DbPorte;

const LECTURE = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SANS_ESPACE = 'Préciser espace=<slug> : voir hub.mon_compte.';

const objet = { type: 'object', properties: {} };

export const OUTILS_COMPTE: Outil[] = [
  {
    nom: 'hub.adresses_lister',
    app: 'hub',
    local: 'adresses_lister',
    description: 'Mes adresses de connexion : l\'adresse principale, si elle est prouvée, et les adresses secondaires prouvées. Lecture seule.',
    inputSchema: objet,
    annotations: LECTURE,
  },
  {
    nom: 'hub.federation_lister',
    app: 'hub',
    local: 'federation_lister',
    description: 'Le fournisseur de connexion de mon organisation relié à mon compte (SSO), par espace. Lecture seule.',
    inputSchema: objet,
    annotations: LECTURE,
  },
  {
    nom: 'hub.methodes_connexion',
    app: 'hub',
    local: 'methodes_connexion',
    description: 'Les méthodes de connexion reliées à mon compte (Google, Microsoft, mot de passe). Aucun jeton n\'est rendu. Lecture seule.',
    inputSchema: objet,
    annotations: LECTURE,
  },
  {
    nom: 'hub.nom_modifier',
    app: 'hub',
    local: 'nom_modifier',
    description:
      'Changer le nom affiché de mon compte, dans les apps et dans les documents de mes organisations. Ne change jamais l\'adresse : celle-ci se change à l\'écran, avec une preuve récente.',
    inputSchema: {
      type: 'object',
      properties: { nom: { type: 'string', description: 'Le nouveau nom (1 à 120 caractères).' } },
      required: ['nom'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    nom: 'hub.coffre_lister',
    app: 'hub',
    local: 'coffre_lister',
    description: 'Les secrets du coffre de mon organisation, avec leur nom, leur genre, leur app et les quatre derniers caractères. Jamais la valeur : elle ne sort d\'aucun outil. Lecture seule.',
    inputSchema: objet,
    annotations: LECTURE,
  },
  {
    nom: 'hub.coffre_journal',
    app: 'hub',
    local: 'coffre_journal',
    description: 'Le journal du coffre de mon organisation : qui a lu, posé ou retiré quoi, et quand. Jamais de valeur. Propriétaire ou admin seulement. Lecture seule.',
    inputSchema: {
      type: 'object',
      properties: { limite: { type: 'number', description: 'Nombre de lignes, de 1 à 500 (100 par défaut).' } },
    },
    annotations: LECTURE,
  },
  {
    nom: 'hub.coffre_retirer',
    app: 'hub',
    local: 'coffre_retirer',
    description:
      'Retirer un secret du coffre de mon organisation, par son identifiant (rendu par hub.coffre_lister). Irréversible : poser le secret à nouveau passe par l\'écran. Propriétaire ou admin seulement.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Identifiant UUID du secret.' } },
      required: ['id'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    nom: 'hub.ia_branchements',
    app: 'hub',
    local: 'ia_branchements',
    description: 'Les IA branchées à mon compte (fournisseur, modèle, quatre derniers caractères de la clé, date). Jamais la clé. Lecture seule.',
    inputSchema: objet,
    annotations: LECTURE,
  },
  {
    nom: 'hub.gmail_essai',
    app: 'hub',
    local: 'gmail_essai',
    description: 'Envoie un mail d\'essai par mon compte Gmail, à mon adresse, pour vérifier que l\'envoi fonctionne de bout en bout.',
    inputSchema: objet,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
];

const texte = (v: unknown, erreur = false): Contenu => {
  const t = typeof v === 'string' ? v : JSON.stringify(v);
  return { content: [{ type: 'text', text: t }], ...(erreur ? { isError: true } : {}) };
};

/** Une erreur du coffre se rend par son code, jamais par son message brut. */
function refusCoffre(err: unknown): Contenu {
  if (err instanceof ErreurCoffre) return texte({ erreur: err.raison }, true);
  if (err instanceof CoffreIndisponible) return texte({ erreur: 'coffre_indisponible' }, true);
  return texte({ erreur: 'erreur_interne' }, true);
}

/**
 * Joue un outil de compte. Lève AppInjoignable si le nom n'est pas le sien (la porte l'appelle pour tout outil `hub.*` qui n'est
 * pas le sien). Aucun appel au coffre ni à une app n'a lieu avant les refus de forme et de droits.
 */
export async function executerCompte(db: DbCompte, qui: Appelant, o: Outil, params: Record<string, unknown>, tenantId: string | undefined): Promise<Contenu> {
  if (!OUTILS_COMPTE.some((x) => x.nom === o.nom)) throw new AppInjoignable(`${o.nom} ne se joue pas ici`);
  if (qui.service) return texte('Réservé aux personnes : un compte de service ne joue pas cet outil. Rien n\'a été fait.', true);

  switch (o.nom) {
    case 'hub.adresses_lister': {
      const u = await db.user.findUnique({ where: { id: qui.userId }, select: { id: true, email: true, emailVerified: true } });
      if (!u) return texte('Compte introuvable.', true);
      const prouvees = await adressesProuvees(db, u);
      return texte({ principale: u.email, principale_prouvee: Boolean(u.emailVerified), secondaires: prouvees.filter((e) => e !== normaliserEmail(u.email)) });
    }
    case 'hub.federation_lister': {
      const u = await db.user.findUnique({ where: { id: qui.userId }, select: { id: true, email: true, emailVerified: true, supabaseUserId: true } });
      if (!u) return texte('Compte introuvable.', true);
      return texte({ liaisons: await liaisonsDe(db, u) });
    }
    case 'hub.methodes_connexion': {
      const rows = await db.account.findMany({ where: { userId: qui.userId }, select: { id: true, provider: true, providerAccountId: true, type: true }, orderBy: { provider: 'asc' } });
      // Liste blanche des champs : jamais un jeton, même si la requête en rapportait un.
      return texte({ fournisseurs: rows.map((a) => ({ id: a.id, provider: a.provider, providerAccountId: a.providerAccountId, type: a.type })) });
    }
    case 'hub.nom_modifier': {
      if (params.email !== undefined) return texte('Changer l\'adresse se fait à l\'écran, avec une preuve récente. Rien n\'a été fait.', true);
      const nom = typeof params.nom === 'string' ? params.nom.trim() : '';
      if (nom.length < 1 || nom.length > 120) return texte('nom : de 1 à 120 caractères.', true);
      await db.user.update({ where: { id: qui.userId }, data: { name: nom } });
      diffuserNom(qui.hubUserId, nom);
      return texte({ ok: true, nom });
    }
    case 'hub.ia_branchements': {
      return texte({ branchements: await branchementsDe(db, qui.hubUserId) });
    }
    case 'hub.gmail_essai': {
      try {
        const r = await envoyerEssaiGmail(qui.userId, qui.email);
        return texte({ ok: true, message_id: r.messageId, sent_at: r.sentAt.toISOString() });
      } catch (err) {
        if (err instanceof MailProviderNotLinkedError) return texte({ error: 'provider_not_linked', message: 'Aucun compte Gmail relié : le relier à l\'écran.' }, true);
        if (err instanceof MailNeedsReauthError) return texte({ error: 'needs_reauth', message: 'Autorisation Gmail révoquée : la reconnecter à l\'écran.' }, true);
        if (err instanceof MailProviderUnreachableError) return texte({ error: 'provider_unreachable' }, true);
        return texte({ error: 'internal_error' }, true);
      }
    }
    case 'hub.coffre_lister':
    case 'hub.coffre_journal':
    case 'hub.coffre_retirer': {
      if (!tenantId) return texte(SANS_ESPACE, true);
      try {
        if (o.nom === 'hub.coffre_lister') {
          // Liste blanche des champs : la valeur ne sort d'aucun outil, même si le port en rapportait une.
          const secrets = await lister(portsParDefaut(), tenantId, qui.hubUserId);
          return texte({ secrets: secrets.map((s) => ({ id: s.id, nom: s.nom, genre: s.genre, app: s.app, fin: s.fin })) });
        }
        if (o.nom === 'hub.coffre_journal') {
          const brut = Number(params.limite ?? 100);
          const limite = Number.isFinite(brut) ? Math.min(Math.max(Math.floor(brut), 1), 500) : 100;
          const lignes = await auditer(portsParDefaut(), { tenantId, hubUserId: qui.hubUserId, limite });
          return texte({ audit: lignes.map((l) => ({ id: l.id, quand: l.quand, qui: l.qui, org: l.org, nom: l.nom, app: l.app, action: l.action })) });
        }
        const id = typeof params.id === 'string' ? params.id : '';
        if (!UUID.test(id)) return texte({ erreur: 'requete_invalide' }, true);
        const ok = await supprimer(portsParDefaut(), { tenantId, hubUserId: qui.hubUserId, id });
        return ok ? texte({ supprime: true }) : texte({ erreur: 'introuvable' }, true);
      } catch (err) {
        return refusCoffre(err);
      }
    }
    default:
      throw new AppInjoignable(`${o.nom} ne se joue pas ici`);
  }
}
