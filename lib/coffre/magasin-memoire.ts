/**
 * Ports du coffre en mémoire (VER-284, stockage interchangeable). Pour les tests du service, sans Prisma. Même contrat
 * que `magasin-prisma.ts` : ne voit que des scellés, et ne sort jamais une colonne de liste avec son scellé.
 */
import { DoublonNom, type EspacesCoffre, type FiltreScelle, type JournalCoffre, type MagasinCoffre, type Meta, type NouveauScelle, type PortsCoffre, type RoleCoffre, type Scelle } from './magasin';

export type MemoireEtat = {
  secrets: Scelle[];
  journal: Array<{ action: string; actor: string; tenantId: string; payload: Record<string, string | null> }>;
  /** Espaces : id, statut. Un statut suspendu ou supprimé ne livre rien à une app. */
  espaces: Array<{ id: string; statut: 'actif' | 'suspendu' | 'supprime' }>;
  /** Rôles : (espace, personne) -> rôle. Absent : pas membre. */
  membres: Array<{ tenantId: string; hubUserId: string; role: RoleCoffre }>;
};

export function memoire(init: Partial<MemoireEtat> = {}): MemoireEtat & { ports: PortsCoffre } {
  const etat: MemoireEtat = { secrets: [], journal: [], espaces: [], membres: [], ...init };
  let seq = 0;
  const meta = ({ scelle: _s, empreinte: _e, ...m }: Scelle): Meta => m;

  const magasin: MagasinCoffre = {
    async inserer(n: NouveauScelle): Promise<Meta> {
      if (etat.secrets.some((s) => s.tenantId === n.tenantId && s.nom === n.nom)) throw new DoublonNom();
      const l: Scelle = { ...n, id: `m${++seq}`, creeLe: new Date(), tourneLe: null, dernierUsage: null };
      etat.secrets.push(l);
      return meta(l);
    },
    async trouver(f: FiltreScelle): Promise<Scelle | null> {
      return etat.secrets.find((s) => s.tenantId === f.tenantId && (f.id === undefined || s.id === f.id) && (f.app === undefined || s.app === f.app) && (f.nom === undefined || s.nom === f.nom)) ?? null;
    },
    async lister(tenantId: string): Promise<Meta[]> {
      return etat.secrets.filter((s) => s.tenantId === tenantId).sort((a, b) => a.nom.localeCompare(b.nom)).map(meta);
    },
    async mettreAJour(id, tenantId, champs): Promise<Meta> {
      const l = etat.secrets.find((s) => s.id === id && s.tenantId === tenantId);
      if (!l) throw new Error('coffre : ligne absente du tenant');
      Object.assign(l, champs);
      return meta(l);
    },
    async supprimer(id, tenantId): Promise<boolean> {
      const i = etat.secrets.findIndex((s) => s.id === id && s.tenantId === tenantId);
      if (i < 0) return false;
      etat.secrets.splice(i, 1);
      return true;
    },
    async marquerUsage(id, tenantId, quand): Promise<void> {
      const l = etat.secrets.find((s) => s.id === id && s.tenantId === tenantId);
      if (l) l.dernierUsage = quand;
    },
  };

  const journal: JournalCoffre = {
    async ecrire(e) {
      etat.journal.push(e);
    },
  };

  const espaces: EspacesCoffre = {
    async tenantVivant(tenantId) {
      return etat.espaces.some((e) => e.id === tenantId && e.statut === 'actif');
    },
    async role(tenantId, hubUserId) {
      return etat.membres.find((m) => m.tenantId === tenantId && m.hubUserId === hubUserId)?.role ?? null;
    },
  };

  return Object.assign(etat, { ports: { magasin, journal, espaces } });
}
