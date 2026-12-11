/**
 * Outils de l'app dans l'atelier (atelier/outils-app.mjs) : le tour se suspend sur `outil_app`, le gestionnaire attend le
 * résultat renvoyé par l'app, et un résultat qui n'arrive pas à l'échéance devient un refus propre.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error module .mjs sans déclaration de types
import { autoriserOutilApp, creerTour, definitionsOutils, outilsValides, schemaZod } from '../../atelier/outils-app.mjs';

type Recu = { chunks: string[]; ended: boolean; writableEnded: boolean; write: (s: string) => void; end: () => void };
const fauxRes = (): Recu => {
  const r: Recu = {
    chunks: [],
    ended: false,
    writableEnded: false,
    write(s: string) {
      r.chunks.push(s);
    },
    end() {
      r.ended = true;
      r.writableEnded = true;
    },
  };
  return r;
};
const lignes = (r: Recu) => r.chunks.join('').trim().split('\n').map((l) => JSON.parse(l));

const OUTIL = { nom: 'create_page', description: 'Crée une page', parametres: { type: 'object', properties: { titre: { type: 'string' } }, required: ['titre'] } };

afterEach(() => {
  vi.useRealTimers();
});

describe('outils reçus : bornés et nommés proprement', () => {
  it('64 outils au plus, un nom sans caractères sûrs est écarté', () => {
    const trop = Array.from({ length: 70 }, (_, i) => ({ nom: `outil_${i}`, description: 'x', parametres: {} }));
    expect(outilsValides(trop)).toHaveLength(64);
    expect(outilsValides([{ nom: 'mauvais nom!', description: 'x', parametres: {} }, OUTIL])).toEqual([OUTIL]);
    expect(outilsValides(undefined)).toEqual([]);
  });
});

describe('schéma : les champs requis sont obligatoires, les autres facultatifs', () => {
  it('un titre manquant est refusé, un champ facultatif absent passe', () => {
    const forme = schemaZod({ type: 'object', properties: { titre: { type: 'string' }, pour: { type: 'integer' } }, required: ['titre'] });
    expect(Object.keys(forme)).toEqual(['titre', 'pour']);
    expect(forme.titre.safeParse({}).success).toBe(false);
    expect(forme.pour.safeParse(undefined).success).toBe(true);
  });
});

describe('le tour se suspend sur un outil d\'app', () => {
  it('émet outil_app puis attente, ferme la réponse, et garde la suite en tampon', () => {
    const t = creerTour({ hubUserId: 'robert', sessionId: 's1' });
    const res = fauxRes();
    t.attacher(res);
    t.suspendre([{ id: 'call_1', nom: 'create_page', input: { titre: 'Accueil' } }]);
    expect(lignes(res)).toEqual([
      { type: 'outil_app', id: 'call_1', nom: 'create_page', arguments: { titre: 'Accueil' } },
      { type: 'attente', ids: ['call_1'] },
    ]);
    expect(res.ended).toBe(true);
    t.ecrire({ type: 'texte', delta: 'après' });
    expect(t.tampon).toHaveLength(1);
    const suite = fauxRes();
    t.attacher(suite);
    expect(lignes(suite)).toEqual([{ type: 'texte', delta: 'après' }]);
    expect(suite.ended).toBe(false);
  });

  it('le résultat renvoyé par l\'app débloque le gestionnaire, avec son texte', async () => {
    const t = creerTour({ hubUserId: 'robert', sessionId: 's1' });
    t.attacher(fauxRes());
    t.suspendre([{ id: 'call_1', nom: 'create_page', input: { titre: 'Accueil' } }]);
    const [def] = definitionsOutils([OUTIL], t);
    const appel = def.gestionnaire({ titre: 'Accueil' });
    expect(t.resoudre('call_1', { texte: 'Page créée', erreur: false })).toBe(true);
    await expect(appel).resolves.toEqual({ content: [{ type: 'text', text: 'Page créée' }] });
  });

  it('course de prod (30/11) : le SDK appelle le gestionnaire AVANT que le tour ne mette l\'appel en file ; il l\'attend, puis reçoit le résultat', async () => {
    const t = creerTour({ hubUserId: 'robert', sessionId: 's1' });
    t.attacher(fauxRes());
    const [def] = definitionsOutils([OUTIL], t);
    const appel = def.gestionnaire({ titre: 'Accueil' });
    await new Promise((r) => setTimeout(r, 120));
    t.suspendre([{ id: 'call_9', nom: 'create_page', input: { titre: 'Accueil' } }]);
    await new Promise((r) => setTimeout(r, 120));
    expect(t.resoudre('call_9', { texte: 'Page créée', erreur: false })).toBe(true);
    await expect(appel).resolves.toEqual({ content: [{ type: 'text', text: 'Page créée' }] });
  });

  it('un résultat arrivé avant que le gestionnaire n\'attende n\'est pas perdu', async () => {
    const t = creerTour({ hubUserId: 'robert', sessionId: 's1' });
    t.attacher(fauxRes());
    t.suspendre([{ id: 'call_2', nom: 'create_page', input: { titre: 'B' } }]);
    t.resoudre('call_2', { texte: 'déjà là', erreur: false });
    const [def] = definitionsOutils([OUTIL], t);
    await expect(def.gestionnaire({ titre: 'B' })).resolves.toEqual({ content: [{ type: 'text', text: 'déjà là' }] });
  });

  it('un identifiant qui n\'est pas ouvert ne reçoit rien (rien n\'est recopié)', () => {
    const t = creerTour({ hubUserId: 'robert', sessionId: 's1' });
    t.attacher(fauxRes());
    t.suspendre([{ id: 'call_1', nom: 'create_page', input: {} }]);
    expect(t.resoudre('inconnu', { texte: 'x', erreur: false })).toBe(false);
  });

  it('sans résultat dans le délai : refus propre (isError), jamais un silence', async () => {
    vi.useFakeTimers();
    const t = creerTour({ hubUserId: 'robert', sessionId: 's1', delaiMs: 5 * 60_000 });
    t.attacher(fauxRes());
    t.suspendre([{ id: 'call_3', nom: 'create_page', input: { titre: 'C' } }]);
    const [def] = definitionsOutils([OUTIL], t);
    const appel = def.gestionnaire({ titre: 'C' });
    let reponse: { isError?: boolean } | null = null;
    appel.then((r: { isError?: boolean }) => {
      reponse = r;
    });
    await vi.advanceTimersByTimeAsync(5 * 60_000 - 1);
    expect(reponse).toBeNull();
    await vi.advanceTimersByTimeAsync(2);
    expect(reponse).toMatchObject({ isError: true });
  });

  it('un nouveau message abandonne l\'appel en attente : refus, pas d\'exécution', async () => {
    const t = creerTour({ hubUserId: 'robert', sessionId: 's1' });
    t.attacher(fauxRes());
    t.suspendre([{ id: 'call_4', nom: 'create_page', input: { titre: 'D' } }]);
    const [def] = definitionsOutils([OUTIL], t);
    const appel = def.gestionnaire({ titre: 'D' });
    t.abandonner();
    await expect(appel).resolves.toMatchObject({ isError: true });
  });

  it('un appel non annoncé par le modèle n\'a pas d\'id : refus après 5 s d\'attente, rien n\'est envoyé à l\'app', async () => {
    const t = creerTour({ hubUserId: 'robert', sessionId: 's1' });
    const [def] = definitionsOutils([OUTIL], t);
    await expect(def.gestionnaire({ titre: 'E' })).resolves.toMatchObject({ isError: true });
  }, 10_000);

  it('un appel est pris dans la file par son nom et ses arguments, d\'abord', () => {
    const t = creerTour({ hubUserId: 'robert', sessionId: 's1' });
    t.attacher(fauxRes());
    t.suspendre([
      { id: 'a', nom: 'create_page', input: { titre: 'Un' } },
      { id: 'b', nom: 'create_page', input: { titre: 'Deux' } },
    ]);
    expect(t.reclamer('create_page', { titre: 'Deux' })).toBe('b');
    expect(t.reclamer('create_page', { titre: 'Un' })).toBe('a');
  });
});

describe('canUseTool : seuls les outils reçus de l\'app sont autorisés, sans approbation', () => {
  it('un outil de l\'app reçu : allow ; un outil inventé : deny', () => {
    const noms = new Set(['create_page']);
    expect(autoriserOutilApp('mcp__app__create_page', noms).behavior).toBe('allow');
    expect(autoriserOutilApp('mcp__app__supprime_tout', noms).behavior).toBe('deny');
    expect(autoriserOutilApp('mcp__veridian__executer_outil', noms).behavior).toBe('deny');
  });
});
