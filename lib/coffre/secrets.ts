/**
 * Secrets du Hub, rangés au Worker coffre-clients (VER-284, décision A). Un module porté n'appelle que ce helper :
 *   lire(organisation, nom)                  → la valeur, ou null
 *   ecrire(organisation, nom, genre, valeur) → pose ou fait tourner
 * Le Hub s'authentifie lui-même (jeton `hub`, 5 minutes). Les secrets de la plateforme vont dans `plateforme` (décision B).
 * Les tests des modules portés injectent une version en mémoire (`definirSecretsHub`), sans réseau ni clé.
 */
import { jetonHubPour, type PortsJeton, type Portee } from './jeton-coffre';
import type { CoffreClients } from './magasin';
import { portsParDefaut } from './magasin-prisma';
import { ErreurCoffre } from './service';

export const ORGANISATION_PLATEFORME = 'plateforme';

export interface SecretsHub {
  lire(organisation: string, nom: string): Promise<string | null>;
  ecrire(organisation: string, nom: string, genre: string, valeur: string, app?: string | null): Promise<void>;
  /** Retire un secret (nettoyage d'une version remplacée ou d'une connexion coupée). Absent : rien à faire. Facultatif : un double de test peut l'omettre. */
  supprimer?(organisation: string, nom: string): Promise<void>;
}

/** Genres ouverts (décision C) : une forme, pas une liste. */
export const GENRE_SECRET = /^[a-z][a-z0-9-]{1,39}$/;

export function secretsHub(p: { clients: CoffreClients; jetons: PortsJeton }): SecretsHub {
  const jeton = (organisation: string, portees: Portee[]) => jetonHubPour(p.jetons, organisation, portees);
  return {
    async lire(organisation, nom) {
      const v = await p.clients.valeur(await jeton(organisation, ['coffre:lecture']), nom);
      return v ? v.valeur : null;
    },
    async ecrire(organisation, nom, genre, valeur, app = null) {
      if (!GENRE_SECRET.test(genre)) throw new ErreurCoffre('genre_invalide', 400);
      const j = await jeton(organisation, ['coffre:lecture', 'coffre:ecriture']);
      const existant = (await p.clients.lister(j)).find((m) => m.nom === nom);
      if (!existant) {
        await p.clients.poser(j, { nom, genre, app, valeur });
        return;
      }
      try {
        await p.clients.tourner(j, existant.id, valeur);
      } catch (e) {
        // Déjà la bonne valeur : rien à faire, c'est l'état voulu.
        if (!(e instanceof ErreurCoffre && e.raison === 'valeur_identique')) throw e;
      }
    },
    async supprimer(organisation, nom) {
      const j = await jeton(organisation, ['coffre:lecture', 'coffre:ecriture']);
      const existant = (await p.clients.lister(j)).find((m) => m.nom === nom);
      if (existant) await p.clients.supprimer(j, existant.id);
    },
  };
}

/** Les secrets de l'organisation par défaut : le Worker, URL et clés du Hub. */
export function secretsHubParDefaut(): SecretsHub {
  return secretsHub(portsParDefaut());
}

let courant: SecretsHub | null = null;

/** Injection pour les tests des modules portés : une version en mémoire. `null` rétablit le défaut. */
export function definirSecretsHub(s: SecretsHub | null): void {
  courant = s;
}

export function secretsHubCourant(): SecretsHub {
  return courant ?? secretsHubParDefaut();
}
