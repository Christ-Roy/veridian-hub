/**
 * Ports du coffre d'organisation (VER-284). Le service ne parle qu'à ces interfaces, jamais à Prisma : un magasin ne voit
 * que des SCELLÉS (jamais une valeur en clair), le chiffrement reste au-dessus, dans lib/coffre/service.ts.
 * Implémentations : `magasin-prisma.ts` (par défaut, injectée), `magasin-memoire.ts` (tests).
 */

/** Une ligne telle que stockée. `scelle` et `empreinte` ne sortent jamais d'ici vers une liste. */
export type Scelle = {
  id: string;
  tenantId: string;
  nom: string;
  genre: string;
  app: string | null;
  scelle: string;
  empreinte: string;
  fin: string;
  creeLe: Date;
  tourneLe: Date | null;
  dernierUsage: Date | null;
  auteur: string;
};

/** Ce qu'une liste peut porter : la ligne sans son scellé ni son empreinte. */
export type Meta = Omit<Scelle, 'scelle' | 'empreinte'>;

export type NouveauScelle = Omit<Scelle, 'id' | 'creeLe' | 'tourneLe' | 'dernierUsage'>;

/** Filtre : `tenantId` est toujours là ; `id`, `app`, `nom` restreignent quand ils sont donnés. */
export type FiltreScelle = { tenantId: string; id?: string; app?: string; nom?: string };

/** Le nom est déjà pris dans ce tenant. Le magasin le lève ; le service le traduit en refus (409). */
export class DoublonNom extends Error {
  constructor() {
    super('nom_pris');
    this.name = 'DoublonNom';
  }
}

export interface MagasinCoffre {
  /** Lève DoublonNom si (tenantId, nom) existe déjà. */
  inserer(n: NouveauScelle): Promise<Meta>;
  trouver(f: FiltreScelle): Promise<Scelle | null>;
  /** Sans scellé ni empreinte, trié par nom. */
  lister(tenantId: string): Promise<Meta[]>;
  mettreAJour(id: string, tenantId: string, champs: { scelle: string; empreinte: string; fin: string; tourneLe: Date }): Promise<Meta>;
  supprimer(id: string, tenantId: string): Promise<boolean>;
  marquerUsage(id: string, tenantId: string, quand: Date): Promise<void>;
}

/** Journal d'audit, sans valeur. Une écriture qui échoue lève : une lecture sans trace ne rend rien. */
export interface JournalCoffre {
  ecrire(e: { action: string; actor: string; tenantId: string; payload: Record<string, string | null> }): Promise<void>;
}

export type RoleCoffre = 'owner' | 'admin' | 'member';

/** L'espace : vivant ou non, et le rôle de la personne dedans (null : pas à elle). */
export interface EspacesCoffre {
  tenantVivant(tenantId: string): Promise<boolean>;
  role(tenantId: string, hubUserId: string): Promise<RoleCoffre | null>;
}

export type PortsCoffre = { magasin: MagasinCoffre; journal: JournalCoffre; espaces: EspacesCoffre };
