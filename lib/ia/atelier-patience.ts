/**
 * L'atelier redémarre après une déconnexion (`/connexion/fin` le ferme, Nomad le relance en ~20 s). Un clic « Connecter Claude » dans
 * cette fenêtre tombait sur ECONNREFUSED et l'écran disait « La connexion n'a pas pu démarrer » (Robert, 30/11, 10:19:56 et 10:19:58,
 * atelier de nouveau prêt à 10:20:12). Le Hub patiente donc, borné :
 * - une requête qui n'a PAS atteint l'atelier (connexion refusée, hôte introuvable ou injoignable) se rejoue, quelle que soit l'action ;
 * - une réponse 502/503 (l'atelier ou son proxy pas encore prêt) ne se rejoue que pour une action sans effet de bord (`rejouable`).
 * Tout le reste rend la main tout de suite : un code à usage unique ne part jamais deux fois.
 */
export const NON_RECUE = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);

export const codeDe = (e: unknown): string => (e instanceof Error ? ((e.cause as { code?: string } | undefined)?.code ?? e.message) : 'erreur');

export type Patience = { rejouable: boolean; delaiMs?: number; pasMs?: number; attendre?: (ms: number) => Promise<void>; maintenant?: () => number };

/** Rend la réponse et le nombre d'essais ; lève la dernière erreur si l'atelier ne répond toujours pas à l'échéance. */
export async function avecPatience(essai: () => Promise<Response>, o: Patience): Promise<{ r: Response; essais: number }> {
  const maintenant = o.maintenant ?? Date.now;
  const attendre = o.attendre ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  const fin = maintenant() + (o.delaiMs ?? 40_000);
  const pas = o.pasMs ?? 2_000;
  for (let essais = 1; ; essais += 1) {
    try {
      const r = await essai();
      if (o.rejouable && (r.status === 502 || r.status === 503) && maintenant() + pas < fin) {
        await attendre(pas);
        continue;
      }
      return { r, essais };
    } catch (e) {
      if (!NON_RECUE.has(codeDe(e)) || maintenant() + pas >= fin) throw e;
      await attendre(pas);
    }
  }
}
