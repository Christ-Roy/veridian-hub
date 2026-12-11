/**
 * Table `connecteur_clients` (VER-284) : NOTRE client chez un service (inscription RFC 7591) : son secret (`secret_chiffre`) et le jeton
 * de gestion de l'inscription (`gestion_chiffre`, RFC 7592). Ils appartiennent à Veridian, pas à un espace : organisation `plateforme`,
 * migrés par prudence (CASA). Deux « parties » par ligne ; la colonne ne porte plus qu'une MARQUE `coffre:m0`, que les lectures suivent.
 */
import { prisma } from '@/lib/prisma';
import { dechiffrer } from '@/lib/ia/coffre';
import { emplacementClient } from '@/lib/connecteurs/oauth';
import { estMarque, marque, nomVersion, VERSION_MIGREE } from '@/lib/coffre/versions';

import type { TableMigration } from './moteur';

type Partie = 'secret' | 'gestion';
type Ligne = { connecteur: string; retour: string; partie: Partie; colonne: string };

export const connecteurClients: TableMigration<Ligne> = {
  table: 'connecteur_clients',
  async lignes() {
    const toutes = await prisma.connecteurClient.findMany({ select: { connecteur: true, retour: true, secretChiffre: true, gestionChiffre: true } });
    const parties: Ligne[] = [];
    for (const t of toutes) {
      if (t.secretChiffre && !estMarque(t.secretChiffre)) parties.push({ connecteur: t.connecteur, retour: t.retour, partie: 'secret', colonne: t.secretChiffre });
      if (t.gestionChiffre && !estMarque(t.gestionChiffre)) parties.push({ connecteur: t.connecteur, retour: t.retour, partie: 'gestion', colonne: t.gestionChiffre });
    }
    return parties;
  },
  // L'identifiant d'une ligne ne porte que la clé du connecteur et la partie : jamais l'adresse de retour, ni une valeur.
  id: (l) => `${l.connecteur}:${l.partie}`,
  organisation: (l) => emplacementClient(l.connecteur, l.retour, l.partie).organisation,
  nom: (l) => nomVersion(emplacementClient(l.connecteur, l.retour, l.partie), VERSION_MIGREE),
  genre: (l) => emplacementClient(l.connecteur, l.retour, l.partie).genre,
  app: () => null,
  valeurLegacy(l) {
    const clair = dechiffrer(l.colonne, process.env);
    // Le secret est rangé `{valeur}` ; la gestion est déjà le JSON `{jeton, adresse}` que le code lit.
    if (l.partie === 'secret') return JSON.stringify({ valeur: clair });
    JSON.parse(clair);
    return clair;
  },
  async vider(l) {
    const colonne = l.partie === 'secret' ? 'secretChiffre' : 'gestionChiffre';
    await prisma.connecteurClient.updateMany({ where: { connecteur: l.connecteur, retour: l.retour, [colonne]: l.colonne }, data: { [colonne]: marque(VERSION_MIGREE) } });
  },
};
