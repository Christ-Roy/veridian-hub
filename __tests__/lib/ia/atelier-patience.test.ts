/**
 * Patience pendant le redémarrage de l'atelier (Robert, 30/11 : déconnexion puis « Connecter Claude » aussitôt → échec).
 * Horloge et attente simulées : chaque test dit combien d'essais partent, et quand on abandonne.
 */
import { describe, expect, it } from 'vitest';

import { avecPatience } from '@/lib/ia/atelier-patience';

const refus = () => Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
function horloge() {
  let t = 0;
  return { maintenant: () => t, attendre: async (ms: number) => void (t += ms) };
}
function suite(issues: (Response | Error)[]) {
  let n = 0;
  return {
    essai: async () => {
      const x = issues[Math.min(n++, issues.length - 1)];
      if (x instanceof Error) throw x;
      return x;
    },
    appels: () => n,
  };
}

describe('avecPatience', () => {
  it('connexion refusée pendant le redémarrage, puis l\'atelier répond : réponse rendue au 3e essai', async () => {
    const s = suite([refus(), refus(), new Response('{"url":"x"}', { status: 200 })]);
    const r = await avecPatience(s.essai, { rejouable: false, ...horloge() });
    expect([r.r.status, r.essais]).toEqual([200, 3]);
  });

  it('connexion toujours refusée : abandon à l\'échéance (40 s), l\'erreur remonte', async () => {
    const s = suite([refus()]);
    await expect(avecPatience(s.essai, { rejouable: true, ...horloge() })).rejects.toThrow('fetch failed');
    expect(s.appels()).toBe(20);
  });

  it('une autre erreur réseau (la requête a pu arriver) : aucun second essai', async () => {
    const s = suite([Object.assign(new Error('reset'), { cause: { code: 'ECONNRESET' } })]);
    await expect(avecPatience(s.essai, { rejouable: true, ...horloge() })).rejects.toThrow('reset');
    expect(s.appels()).toBe(1);
  });

  it('502 pour une action rejouable : on attend la vraie réponse', async () => {
    const s = suite([new Response('', { status: 502 }), new Response('', { status: 503 }), new Response('{}', { status: 200 })]);
    expect((await avecPatience(s.essai, { rejouable: true, ...horloge() })).essais).toBe(3);
  });

  it('502 pour une action NON rejouable (un code à usage unique) : rendu tout de suite', async () => {
    const s = suite([new Response('', { status: 502 }), new Response('{}', { status: 200 })]);
    const r = await avecPatience(s.essai, { rejouable: false, ...horloge() });
    expect([r.r.status, s.appels()]).toEqual([502, 1]);
  });

  it('un refus de l\'atelier (4xx) n\'est jamais rejoué', async () => {
    const s = suite([new Response('{"error":"code_invalide"}', { status: 400 })]);
    expect([(await avecPatience(s.essai, { rejouable: true, ...horloge() })).r.status, s.appels()]).toEqual([400, 1]);
  });
});
