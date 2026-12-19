/**
 * Hachage des mots de passe Hub (CASA 1.1.3, NIST SP 800-63B §5.1.1.2).
 *
 * Format courant : `pbkdf2-sha256$<itérations>$<sel base64>$<empreinte base64>` (PBKDF2-HMAC-SHA256, node:crypto).
 * bcrypt n'est pas dans la liste NIST des fonctions de dérivation approuvées : les anciens hachages bcrypt
 * restent lisibles ici, et `aRefaire` demande de les réécrire au format courant à la connexion réussie.
 */
import bcrypt from 'bcryptjs';
import { pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';

export const PBKDF2_ITERATIONS = 600_000;
const PREFIXE = 'pbkdf2-sha256';
const SEL_OCTETS = 16;
const EMPREINTE_OCTETS = 32;

function derive(motDePasse: string, sel: Buffer, iterations: number): Promise<Buffer> {
  return new Promise((resoudre, rejeter) => {
    pbkdf2(motDePasse, sel, iterations, EMPREINTE_OCTETS, 'sha256', (err, cle) => (err ? rejeter(err) : resoudre(cle)));
  });
}

/** Hachage au format courant, sel aléatoire de 16 octets. */
export async function hacherMotDePasse(motDePasse: string): Promise<string> {
  const sel = randomBytes(SEL_OCTETS);
  const cle = await derive(motDePasse, sel, PBKDF2_ITERATIONS);
  return `${PREFIXE}$${PBKDF2_ITERATIONS}$${sel.toString('base64')}$${cle.toString('base64')}`;
}

/**
 * Vérifie un mot de passe contre un hachage stocké. Ne lève jamais : un format inconnu est refusé.
 * `aRefaire` : le mot de passe est juste, mais le hachage n'est pas au format courant (bcrypt, ou PBKDF2 sous le plancher).
 */
export async function comparerMotDePasse(
  saisi: string,
  stocke: string,
): Promise<{ valide: boolean; aRefaire: boolean }> {
  const non = { valide: false, aRefaire: false };
  try {
    if (stocke.startsWith('$2a$') || stocke.startsWith('$2b$') || stocke.startsWith('$2y$')) {
      const valide = await bcrypt.compare(saisi, stocke);
      return { valide, aRefaire: valide };
    }
    const morceaux = stocke.split('$');
    if (morceaux.length !== 4 || `${morceaux[0]}` !== PREFIXE) return non;
    const iterations = Number(morceaux[1]);
    if (!Number.isInteger(iterations) || iterations < 1) return non;
    const sel = Buffer.from(morceaux[2], 'base64');
    const attendu = Buffer.from(morceaux[3], 'base64');
    if (sel.length === 0 || attendu.length !== EMPREINTE_OCTETS) return non;
    const obtenu = await derive(saisi, sel, iterations);
    const valide = timingSafeEqual(obtenu, attendu);
    return { valide, aRefaire: valide && iterations < PBKDF2_ITERATIONS };
  } catch {
    return non;
  }
}
