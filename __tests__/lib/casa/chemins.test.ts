/**
 * CASA 5.1.10 : aucune inclusion ni traversée de chemin à partir d'une entrée utilisateur. Les seules lectures de fichiers
 * du Hub (lib/ia/atelier.ts, lib/mcp/programme-moteur.ts) prennent leur chemin dans l'environnement du serveur ; la clé
 * de l'espace n'entre dans un fichier que comme texte à comparer, après réduction à des caractères hexadécimaux.
 */
import { describe, expect, it } from 'vitest';

import { suffixeAtelier } from '@/lib/ia/atelier-dispatch';

describe('pas de chemin construit à partir d\'une entrée (CASA 5.1.10)', () => {
  it('la clé d\'espace utilisée pour chercher dans le fichier ne garde que des caractères hexadécimaux', () => {
    for (const hostile of ['../../etc/passwd', '..%2f..%2fetc', '/etc/passwd\u0000', 'C:\\Windows\\win.ini', '....//....//x']) {
      expect(suffixeAtelier(hostile)).toMatch(/^[0-9a-f]*$/);
    }
  });
});
