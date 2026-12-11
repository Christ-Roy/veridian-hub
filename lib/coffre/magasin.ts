/**
 * Ports du coffre clients côté Hub (VER-284, séparation de la clé et du chiffré). Le stockage et le chiffrement sont
 * au Worker `coffre-clients` ; le Hub ne tient ni la clé ni le chiffré. Implémentation : `magasin-cloudflare.ts`.
 * Les tests passent par le Worker lui-même, en processus (__tests__/coffre-clients/harnais.ts).
 */

/** Une ligne de liste : jamais de valeur, ni de scellé, ni d'empreinte. */
export type Meta = {
  id: string;
  nom: string;
  genre: string;
  app: string | null;
  fin: string;
  creeLe: string;
  tourneLe: string | null;
  dernierUsage: string | null;
  auteur: string;
};

export type LigneAudit = { id: number; quand: string; qui: string; org: string; nom: string | null; app: string | null; action: string };

/** Le Worker, vu du Hub. Chaque appel porte le jeton déjà émis par `jeton-coffre.ts` : le Worker décide, pas le Hub. */
export interface CoffreClients {
  lister(jeton: string): Promise<Meta[]>;
  poser(jeton: string, n: { nom: string; genre: string; app: string | null; valeur: string }): Promise<{ id: string; fin: string }>;
  tourner(jeton: string, id: string, valeur: string): Promise<{ id: string; fin: string }>;
  supprimer(jeton: string, id: string): Promise<boolean>;
  /** La valeur, pour une app ou un compte de service. Jamais pour une personne (le Worker le refuse). */
  valeur(jeton: string, nom: string): Promise<{ nom: string; genre: string; app: string | null; valeur: string } | null>;
  audit(jeton: string, limite: number): Promise<LigneAudit[]>;
}

/** Espace et rôle, lus dans la base du Hub (Prisma, adaptateur `magasin-prisma.ts`). */
export type RoleCoffre = 'owner' | 'admin' | 'member';
export interface EspacesCoffre {
  tenantVivant(tenantId: string): Promise<boolean>;
  role(tenantId: string, hubUserId: string): Promise<RoleCoffre | null>;
}
