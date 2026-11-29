/**
 * Empreinte d'un identifiant de session IA pour les journaux et l'audit. L'identifiant complet est la clé de la seconde porte de
 * l'atelier (`lib/ia/atelier-appel.ts`) : il ne s'écrit jamais en clair hors de la base (chasse sécu, 30/11 : des sessions complètes
 * étaient dans Loki). L'empreinte reste stable, donc les lignes d'une même conversation se recoupent, sans rien permettre de rejouer.
 */
import { createHash } from 'node:crypto';

export function empreinteSession(id: string | null | undefined): string | null {
  if (!id) return null;
  return `s_${createHash('sha256').update(`ia-session:${id}`).digest('hex').slice(0, 12)}`;
}
