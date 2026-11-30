/** GET /api/ia/v1/models : `veridian-auto` et les alias génériques (lib/ia/modeles.ts) (docs/MON-IA.md). Clé d'instance exigée. */
import { MODELE_VERIDIAN, appDeLaCle, erreurOpenAI } from '@/lib/ia/fournisseur';
import { ALIAS_MODELES } from '@/lib/ia/modeles';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(req: Request) {
  // La liste ne dit rien de l'app : toute clé d'instance d'un émetteur configuré (CRM, Builder) suffit.
  const porteur = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (!appDeLaCle(porteur)) return erreurOpenAI(401, 'cle_instance', 'Authentification refusée.');
  const ids = [MODELE_VERIDIAN, ...Object.keys(ALIAS_MODELES)];
  return Response.json({ object: 'list', data: ids.map((id) => ({ id, object: 'model', created: 1795392000, owned_by: 'veridian' })) });
}
