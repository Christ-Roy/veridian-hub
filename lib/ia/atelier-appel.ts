/**
 * Ce que l'atelier peut demander au Hub pour un tour : vérifié comme une question du chat (session du fil liée
 * au triplet, menace 7 ; interrupteur), puis l'outil joué dans l'espace de la conversation, jamais un autre.
 */
import { estFermee } from '@/lib/federation/obligation';
import { prisma } from '@/lib/prisma';
import { MCP_SCOPE } from '@/lib/mcp/config';
import type { Appelant } from '@/lib/mcp/oauth';

import { estActive, ouvrirSession } from './branchements';
import { MOTEUR_ABONNEMENT } from './atelier';

export type DemandeAtelier = { hubUserId: string; tenantId: string; sessionId: string };

/**
 * Un appel de l'atelier n'arrive que pendant un tour que le Hub vient d'ouvrir (le tour est borné à 180 s, appelerAtelier) :
 * le Hub a touché la session à l'instant. Une session restée sans usage plus de 10 min n'est celle d'aucun tour en cours :
 * un identifiant fuité ou rejoué est refusé (chasse sécu, 30/11 : des sessions complètes avaient été journalisées).
 */
export const TOUR_FRAIS_MS = 10 * 60_000;

export async function appelantPourAtelier(d: Partial<DemandeAtelier> & { app?: string }): Promise<{ qui: Appelant; t: DemandeAtelier } | null> {
  // Chaque refus dit sa raison, sans identifiant (30/11 : un 403 « session_refusee » muet a coûté une enquête).
  const refus = (raison: string) => {
    console.warn(JSON.stringify({ tag: '[ia][atelier-outil] refus', raison }));
    return null;
  };
  if (typeof d.hubUserId !== 'string' || typeof d.tenantId !== 'string' || typeof d.sessionId !== 'string') return refus('demande_incomplete');
  const session = await prisma.iaSession.findUnique({ where: { id: d.sessionId } }).catch(() => null);
  if (!session) return refus('session_inconnue');
  if (session.hubUserId !== d.hubUserId || session.tenantId !== d.tenantId) return refus('session_etrangere');
  if (session.moteur !== MOTEUR_ABONNEMENT) return refus('moteur');
  if (!session.lastUsedAt || Date.now() - new Date(session.lastUsedAt).getTime() > TOUR_FRAIS_MS) return refus('tour_perime');
  const triplet = { hubUserId: d.hubUserId, app: session.app, tenantId: d.tenantId };
  if (!(await ouvrirSession(prisma, triplet, MOTEUR_ABONNEMENT, d.sessionId))) return refus('session_non_ouverte');
  if (!(await estActive(prisma, triplet))) return refus('ia_eteinte');
  // Aucune session ici : l'espace de la conversation se ferme avec lui.
  if (await estFermee(prisma, d.hubUserId, { par: 'personne' }, d.tenantId)) return refus('organisation_fermee');
  const user = await prisma.user.findFirst({ where: { supabaseUserId: d.hubUserId }, select: { id: true, email: true, name: true } });
  if (!user?.email) return null;
  return {
    t: { hubUserId: d.hubUserId, tenantId: d.tenantId, sessionId: d.sessionId },
    qui: { hubUserId: d.hubUserId, clientId: 'mon-ia-atelier', clientName: 'Assistant Veridian', scope: MCP_SCOPE, email: user.email, name: user.name ?? null, userId: user.id, preuve: { par: 'personne' } },
  };
}
