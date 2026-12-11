/**
 * Point d'entrée du Worker `coffre-clients` (VER-284). Les dépendances réelles : fetch global et l'horloge.
 * Toute la logique vit dans gerer.ts, testée sans Cloudflare.
 */
import { gerer } from './gerer';
import type { Env } from './types';

const worker = {
  fetch(req: Request, env: Env): Promise<Response> {
    return gerer(req, env, { fetch: (url, init) => fetch(url, init), maintenant: () => Date.now() });
  },
};

export default worker;
