/** CASA 1.1.3 : hachage des mots de passe par une fonction approuvée (NIST SP 800-63B §5.1.1.2), ancien bcrypt relu puis re-haché. */
import bcrypt from 'bcryptjs';
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { comparerMotDePasse, hacherMotDePasse, PBKDF2_ITERATIONS } from '@/lib/auth/mot-de-passe-hash';

describe('hachage des mots de passe (CASA 1.1.3)', () => {
  it('hache en PBKDF2-SHA256 avec sel aléatoire et au moins 600 000 itérations', async () => {
    const h = await hacherMotDePasse('Motdepasse10');
    expect(h).toMatch(/^pbkdf2-sha256\$600000\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
    expect(PBKDF2_ITERATIONS).toBeGreaterThanOrEqual(600_000);
    expect(await hacherMotDePasse('Motdepasse10')).not.toBe(h);
  });

  it('valide le bon mot de passe, refuse le faux, sans aRefaire pour un hachage courant', async () => {
    const h = await hacherMotDePasse('Motdepasse10');
    expect(await comparerMotDePasse('Motdepasse10', h)).toEqual({ valide: true, aRefaire: false });
    expect(await comparerMotDePasse('Motdepasse11', h)).toEqual({ valide: false, aRefaire: false });
  });

  it('relit un ancien hachage bcrypt (coût 10) et le marque à refaire', async () => {
    const ancien = await bcrypt.hash('Motdepasse10', 10);
    expect(await comparerMotDePasse('Motdepasse10', ancien)).toEqual({ valide: true, aRefaire: true });
    expect((await comparerMotDePasse('Motdepasse11', ancien)).valide).toBe(false);
  });

  it("marque à refaire un PBKDF2 sous le plancher d'itérations", async () => {
    const sel = randomBytes(16);
    const faible = `pbkdf2-sha256$1000$${sel.toString('base64')}$${pbkdf2Sync('Motdepasse10', sel, 1000, 32, 'sha256').toString('base64')}`;
    expect(await comparerMotDePasse('Motdepasse10', faible)).toEqual({ valide: true, aRefaire: true });
  });

  it("refuse un hachage d'un format inconnu, sans jamais lever", async () => {
    expect(await comparerMotDePasse('x', 'md5$abc')).toEqual({ valide: false, aRefaire: false });
    expect(await comparerMotDePasse('x', '')).toEqual({ valide: false, aRefaire: false });
  });
});
