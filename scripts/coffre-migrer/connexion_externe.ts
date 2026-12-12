/**
 * Table `connexions_externes` (VER-284) : les jetons personnels Gmail, Microsoft, Infomaniak (et autres services MCP) de chaque personne.
 * Deux secrets par ligne, donc deux « parties » : les jetons (`acces_chiffre`, `refresh_chiffre`, un seul secret `{acces, refresh}`)
 * et le rebranchement en attente (`attente_chiffre`). Chacun va au Worker sous l'organisation `plateforme` (une connexion est à une
 * personne, sans espace), version `m0` ; la colonne ne porte plus qu'une MARQUE `coffre:m0`, que les lectures suivent.
 */
import { prisma } from '@/lib/prisma';
import { dechiffrer } from '@/lib/ia/coffre';
import { emplacementAttente, emplacementJetons, type JetonsLus } from '@/lib/connecteurs/coffre';
import { estMarque, marque, nomVersion, VERSION_MIGREE } from '@/lib/coffre/versions';

import type { TableMigration } from './moteur';

type Partie = 'jetons' | 'attente';
type Ligne = { id: string; hubUserId: string; connecteur: string; partie: Partie; accesChiffre: string; refreshChiffre: string | null; attenteChiffre: string | null };

const emplacement = (l: Ligne) => (l.partie === 'jetons' ? emplacementJetons(l.hubUserId, l.connecteur) : emplacementAttente(l.hubUserId, l.connecteur));

export const connexionExterne: TableMigration<Ligne> = {
  table: 'connexion_externe',
  async lignes() {
    const toutes = await prisma.connexionExterne.findMany({ select: { id: true, hubUserId: true, connecteur: true, accesChiffre: true, refreshChiffre: true, attenteChiffre: true } });
    const parties: Ligne[] = [];
    for (const t of toutes) {
      if (!estMarque(t.accesChiffre)) parties.push({ ...t, partie: 'jetons' });
      if (t.attenteChiffre && !estMarque(t.attenteChiffre)) parties.push({ ...t, partie: 'attente' });
    }
    return parties;
  },
  id: (l) => `${l.id}:${l.partie}`,
  organisation: (l) => emplacement(l).organisation,
  nom: (l) => nomVersion(emplacement(l), VERSION_MIGREE),
  genre: (l) => emplacement(l).genre,
  app: () => null,
  valeurLegacy(l) {
    if (l.partie === 'attente') {
      const brut = dechiffrer(l.attenteChiffre!, process.env);
      JSON.parse(brut); // doit être lisible comme le code le lit ; sinon l'échec est compté
      return brut;
    }
    const j: JetonsLus = { acces: dechiffrer(l.accesChiffre, process.env), refresh: l.refreshChiffre ? dechiffrer(l.refreshChiffre, process.env) : null };
    return JSON.stringify(j);
  },
  async vider(l) {
    // Même arbitre que le code : si un renouvellement ou un rebranchement est passé entre la lecture et ici, la colonne a changé : rien n'est touché.
    if (l.partie === 'jetons') {
      await prisma.connexionExterne.updateMany({
        where: { id: l.id, accesChiffre: l.accesChiffre },
        data: { accesChiffre: marque(VERSION_MIGREE), refreshChiffre: l.refreshChiffre ? marque(VERSION_MIGREE) : null },
      });
    } else {
      await prisma.connexionExterne.updateMany({ where: { id: l.id, attenteChiffre: l.attenteChiffre }, data: { attenteChiffre: marque(VERSION_MIGREE) } });
    }
  },
};
