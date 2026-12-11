// Secrets du Hub en mémoire, pour les tests des modules portés (VER-284). Même contrat que `secretsHub` : lire/ecrire par
// (organisation, nom). Aucun réseau, aucune clé. Le vrai Worker est testé ailleurs (__tests__/lib/coffre/secrets.test.ts).
import { ErreurCoffre } from '@/lib/coffre/service';
import type { SecretsHub } from '@/lib/coffre/secrets';

export function secretsMemoire(): { secrets: SecretsHub; valeurs: Map<string, { genre: string; valeur: string }> } {
  const valeurs = new Map<string, { genre: string; valeur: string }>();
  const cle = (org: string, nom: string) => `${org}\u0000${nom}`;
  const secrets: SecretsHub = {
    async lire(org, nom) {
      return valeurs.get(cle(org, nom))?.valeur ?? null;
    },
    async ecrire(org, nom, genre, valeur) {
      valeurs.set(cle(org, nom), { genre, valeur });
    },
    async supprimer(org, nom) {
      return valeurs.delete(cle(org, nom));
    },
  };
  return { secrets, valeurs };
}

/** Le Worker pas encore câblé (COFFRE_WORKER_URL absente) : tout lève `coffre_indisponible`, comme en prod aujourd'hui. */
export const secretsAbsent: SecretsHub = {
  lire: async () => {
    throw new ErreurCoffre('coffre_indisponible', 503);
  },
  ecrire: async () => {
    throw new ErreurCoffre('coffre_indisponible', 503);
  },
  supprimer: async () => {
    throw new ErreurCoffre('coffre_indisponible', 503);
  },
};
