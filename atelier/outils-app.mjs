// Les outils de l'application appelante (Builder, CRM…) envoyés par le Hub dans `tools` (format OpenAI) : ils deviennent
// un second serveur MCP, « app », dont le gestionnaire n'exécute RIEN. Il émet `outil_app` sur le flux du tour, puis le tour
// se suspend (`attente`) : c'est l'app qui exécute, chez l'utilisateur. Le résultat revient par `/tour/resultat` (Hub, signé)
// et la suite du tour par `/tour/suite`. Un résultat qui n'arrive pas dans les 5 minutes devient un refus propre.
//
// Ce module ne parle à aucun SDK : la glue `tool()` / `createSdkMcpServer` reste dans serveur.mjs (testable à part).
import { z } from 'zod';

export const PREFIXE_APP = 'mcp__app__';
export const DELAI_OUTIL_MS = 5 * 60_000;
export const OUTILS_MAX = 64;
const NOM_VALIDE = /^[A-Za-z0-9_-]{1,64}$/;

export const estOutilApp = (nomMcp) => typeof nomMcp === 'string' && nomMcp.startsWith(PREFIXE_APP);
export const nomDeLApp = (nomMcp) => nomMcp.slice(PREFIXE_APP.length);

/** Les outils reçus du Hub, bornés et nommés proprement (un nom sans caractères sûrs est écarté). */
export function outilsValides(outils) {
  if (!Array.isArray(outils)) return [];
  return outils
    .filter((o) => o && typeof o.nom === 'string' && NOM_VALIDE.test(o.nom))
    .slice(0, OUTILS_MAX)
    .map((o) => ({
      nom: o.nom,
      description: typeof o.description === 'string' ? o.description.slice(0, 1000) : o.nom,
      parametres: o.parametres && typeof o.parametres === 'object' && !Array.isArray(o.parametres) ? o.parametres : { type: 'object', properties: {} },
    }));
}

/** JSON Schema → forme zod (ZodRawShape, ce qu'attend `tool()`). Un type inconnu reste libre (z.any). */
export function schemaZod(schema) {
  const props = schema && typeof schema === 'object' && schema.properties && typeof schema.properties === 'object' ? schema.properties : {};
  const requis = new Set(Array.isArray(schema?.required) ? schema.required : []);
  const forme = {};
  for (const [cle, def] of Object.entries(props)) {
    let t = typeZod(def);
    if (def && typeof def.description === 'string') t = t.describe(def.description.slice(0, 500));
    forme[cle] = requis.has(cle) ? t : t.optional();
  }
  return forme;
}

function typeZod(def) {
  if (!def || typeof def !== 'object') return z.any();
  if (Array.isArray(def.enum) && def.enum.length && def.enum.every((v) => typeof v === 'string')) return z.enum(def.enum);
  switch (def.type) {
    case 'string':
      return z.string();
    case 'number':
      return z.number();
    case 'integer':
      return z.number().int();
    case 'boolean':
      return z.boolean();
    case 'array':
      return z.array(def.items ? typeZod(def.items) : z.any());
    case 'object':
      return def.properties && typeof def.properties === 'object' ? z.object(schemaZod(def)) : z.record(z.string(), z.any());
    default:
      return z.any();
  }
}

/** La décision de `canUseTool` pour un outil d'app : autorisé s'il fait partie des outils reçus pour ce tour, sans approbation. */
export function autoriserOutilApp(nomMcp, nomsApp) {
  return estOutilApp(nomMcp) && nomsApp.has(nomDeLApp(nomMcp)) ? { behavior: 'allow' } : { behavior: 'deny', message: 'outil inconnu' };
}

/** Forme canonique (clés triées) pour comparer les arguments d'un appel à ceux déclarés. */
const canon = (v) => {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
};

/**
 * Un tour de l'atelier : son flux (ce qui va au Hub), ses appels d'outils d'app en attente, et leurs résultats.
 * `res` : la réponse HTTP du Hub quand elle est ouverte ; sans elle (le Hub est parti, tour suspendu), le flux se tamponne
 * et attend `attacher`. `delaiMs` : au-delà, chaque appel en attente rend un refus (jamais un silence).
 */
export function creerTour({ hubUserId, sessionId, delaiMs = DELAI_OUTIL_MS }) {
  const t = {
    hubUserId,
    sessionId,
    res: null,
    tampon: [],
    fini: false,
    suspendu: false,
    arret: null,
    file: [], // appels d'outils d'app annoncés par le modèle, pas encore pris en charge par leur gestionnaire
    ouverts: new Map(), // id -> resolve, ou null si pas encore attendu : appels émis, sans résultat
    recus: new Map(), // id -> résultat arrivé avant que le gestionnaire n'attende
    minuterie: null,

    /** Écrit un événement : dans la réponse ouverte, sinon dans le tampon (ordre conservé). */
    ecrire(o) {
      const ligne = `${JSON.stringify(o)}\n`;
      if (t.res && !t.res.writableEnded) t.res.write(ligne);
      else t.tampon.push(ligne);
    },

    /** Ouvre (ou rouvre) la réponse : vide le tampon ; un tour déjà terminé se clôt tout de suite. */
    attacher(res) {
      t.res = res;
      for (const l of t.tampon.splice(0)) res.write(l);
      if (t.fini) {
        res.end();
        t.res = null;
      }
      return t;
    },

    detacher(res) {
      if (t.res === res) t.res = null;
    },

    /** Fin normale du tour : rien ne s'attend plus, la réponse ouverte se ferme. */
    terminer() {
      t.fini = true;
      clearTimeout(t.minuterie);
      if (t.res && !t.res.writableEnded) t.res.end();
      t.res = null;
    },

    /**
     * Suspend le tour sur des appels d'outils d'app : émet `outil_app` pour chacun, puis `attente`, et ferme la réponse.
     * Le tour continue en tampon ; l'expiration refuse ce qui n'a pas reçu de résultat.
     */
    suspendre(appels) {
      for (const a of appels) {
        t.file.push({ id: a.id, nom: a.nom, input: a.input ?? {} });
        t.ouverts.set(a.id, null);
        t.ecrire({ type: 'outil_app', id: a.id, nom: a.nom, arguments: a.input ?? {} });
      }
      t.ecrire({ type: 'attente', ids: appels.map((a) => a.id) });
      t.suspendu = true;
      const r = t.res;
      t.res = null;
      if (r && !r.writableEnded) r.end();
      clearTimeout(t.minuterie);
      t.minuterie = setTimeout(() => t.expirer(), delaiMs);
      t.minuterie.unref?.();
    },

    /** Prend, pour un appel du modèle, l'id de l'appel émis (même nom, mêmes arguments d'abord ; sinon le premier du nom). */
    reclamer(nom, args) {
      const cle = canon(args ?? {});
      let i = t.file.findIndex((e) => e.nom === nom && canon(e.input) === cle);
      if (i < 0) i = t.file.findIndex((e) => e.nom === nom);
      if (i < 0) return null;
      return t.file.splice(i, 1)[0].id;
    },

    /** Le gestionnaire attend le résultat de cet appel : rendu tout de suite s'il est déjà là. */
    attendreOutil(id) {
      if (t.recus.has(id)) {
        const r = t.recus.get(id);
        t.recus.delete(id);
        return Promise.resolve(r);
      }
      return new Promise((resolve) => {
        t.ouverts.set(id, resolve);
      });
    },

    /** Résultat reçu du Hub pour un appel ouvert. Faux si l'appel n'est pas (ou plus) ouvert : rien n'est recopié. */
    resoudre(id, r) {
      if (!t.ouverts.has(id)) return false;
      const attente = t.ouverts.get(id);
      t.ouverts.delete(id);
      if (attente) attente(r);
      else t.recus.set(id, r);
      return true;
    },

    /** Expiration : chaque appel ouvert rend un refus propre, et le modèle poursuit. */
    expirer() {
      for (const id of Array.from(t.ouverts.keys())) t.resoudre(id, { texte: "L'application n'a pas répondu dans les 5 minutes : l'outil n'a pas été exécuté.", erreur: true });
      t.file.length = 0;
    },

    /** Un nouveau message de l'utilisateur remplace un tour suspendu : ses appels en attente sont refusés, le tour s'arrête. */
    abandonner() {
      for (const id of Array.from(t.ouverts.keys())) t.resoudre(id, { texte: "L'utilisateur a envoyé un autre message : l'outil n'a pas été exécuté.", erreur: true });
      clearTimeout(t.minuterie);
      t.arret?.abort();
    },
  };
  return t;
}

/**
 * Définitions des outils d'app pour le serveur MCP « app » : nom, description, forme zod, gestionnaire. Le gestionnaire
 * n'exécute rien : il prend son appel dans la file du tour et attend le résultat renvoyé par l'app.
 */
export function definitionsOutils(outils, tour) {
  return outilsValides(outils).map((o) => ({
    nom: o.nom,
    description: o.description,
    forme: schemaZod(o.parametres),
    gestionnaire: async (args) => {
      // Le SDK peut appeler le gestionnaire AVANT que la boucle du tour n'ait vu le message de l'outil (et l'ait mis en file) :
      // on attend qu'il y soit, 5 s au plus (prod, 30/11 : sans cela, « outil indisponible » et le tour finissait sans l'app).
      let id = tour.reclamer(o.nom, args);
      for (let i = 0; !id && i < 100; i += 1) {
        await new Promise((r) => setTimeout(r, 50));
        id = tour.reclamer(o.nom, args);
      }
      if (!id) return { content: [{ type: 'text', text: "Outil indisponible : l'application n'a pas reçu cet appel." }], isError: true };
      const r = await tour.attendreOutil(id);
      return { content: [{ type: 'text', text: String(r.texte ?? '') }], ...(r.erreur ? { isError: true } : {}) };
    },
  }));
}
