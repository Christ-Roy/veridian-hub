/**
 * Plafonds des routes « Connecter Claude » (VER-278), partagés entre les instances (compteur en base). Hors du fichier de route : Next
 * n'accepte dans un route.ts que ses propres exports (GET, POST, runtime…), un limiteur exporté y fait échouer le build.
 */
import { RateLimiter } from '@/lib/auth/rate-limit';

/** Créer ou fermer un atelier : 10 demandes par 10 min et par compte. */
export const connecterLimiter = new RateLimiter({ name: 'ia-atelier-connecter', capacity: 10, windowMs: 10 * 60_000 });
/** Lire l'état de l'atelier (la page le relit pendant la naissance) : 120 par 10 min et par compte. */
export const etatLimiter = new RateLimiter({ name: 'ia-atelier-etat', capacity: 120, windowMs: 10 * 60_000 });
