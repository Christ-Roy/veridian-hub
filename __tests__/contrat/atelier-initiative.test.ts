/**
 * Contrat : le cadre de Robert (29/11/2026, VER-278) : « je peux utilise claude dans mon saas avec l'abo de mes user si je
 * touche pas au harnais et si c'est le user qui est a l'initiative et pas l'app ».
 *
 * Un tour de l'abonnement (`appelerAtelier('/tour', …)`) ne part QUE d'une requête d'utilisateur. Les seuls points d'appel
 * autorisés sont listés ici ; un nouveau, n'importe où (cron, minuteur, automatisme, script), fait échouer ce test. Dans
 * l'atelier, aucun minuteur, et le binaire n'est lancé pour un tour que dans le traitement de `/tour`.
 * Ajouter un point d'appel demande l'accord de Robert : c'est son cadre, pas un détail technique.
 */
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { code, parcourir, sansCommentaires } from './source';

/** Les seuls points d'appel de `/tour`, tous deux servis à une requête d'utilisateur. */
const AUTORISES: Record<string, string> = {
  'lib/ia/chat-abonnement.ts': 'tourAbonnement, appelée par la seule route POST /api/ia/chat (question tapée dans la fenêtre)',
  'app/api/ia/v1/chat/completions/route.ts': 'relais du chat natif du CRM : message envoyé par le membre, assertion initiative « utilisateur »',
};
/** Appels à chemin calculé : chaque table de chemins est relue ci-dessous et ne contient jamais `/tour`. */
const CHEMIN_CALCULE = ['app/api/ia/abonnement/route.ts'];

const SOURCES = ['app', 'lib', 'components', 'utils', 'contexts', 'scripts', 'programme', 'oidc']
  .flatMap((d) => {
    try {
      return parcourir(d);
    } catch {
      return [];
    }
  })
  .filter((p) => /\.(ts|tsx|js|mjs|cjs)$/.test(p));

const TOUR_DIRECT = /appelerAtelier\s*\(\s*(['"`])\/tour\1/;
const APPEL_CALCULE = /appelerAtelier\s*\((?!\s*['"`])/g;
const TOUR_LITTERAL = /(['"`])\/tour\1/;

function relever(sources: { chemin: string; src: string }[]) {
  const directs = sources.filter((s) => TOUR_DIRECT.test(s.src)).map((s) => s.chemin);
  // Un appel calculé (variable, table) hors définition de la fonction elle-même.
  const calcules = sources.filter((s) => [...s.src.matchAll(APPEL_CALCULE)].some((m) => !/function\s+$/.test(s.src.slice(Math.max(0, m.index - 20), m.index)))).map((s) => s.chemin);
  // Un fichier qui parle à l'atelier ET écrit le chemin `/tour` quelque part (indirection : const c = '/tour').
  const indirects = sources.filter((s) => /appelerAtelier/.test(s.src) && TOUR_LITTERAL.test(s.src) && !TOUR_DIRECT.test(s.src)).map((s) => s.chemin);
  return { directs, calcules, indirects };
}

const lus = SOURCES.map((chemin) => ({ chemin, src: code(chemin) }));
const releve = relever(lus);

describe('cadre (c, d) : un tour de l\'abonnement ne part que d\'une action de l\'utilisateur', () => {
  it('l\'outil voit un appel direct, calculé et indirect (contrôle positif sur du code synthétique)', () => {
    const r = relever([
      { chemin: 'cron.ts', src: "setInterval(() => appelerAtelier( \"/tour\", {}), 1000)" },
      { chemin: 'calc.ts', src: 'appelerAtelier(CHEMIN, {})' },
      { chemin: 'ind.ts', src: "const c = '/tour'; appelerAtelier(c, {})" },
      { chemin: 'def.ts', src: 'export async function appelerAtelier(chemin: string) {}' },
    ]);
    expect(r.directs).toEqual(['cron.ts']);
    expect(r.calcules).toEqual(['calc.ts', 'ind.ts']);
    expect(r.indirects).toEqual(['ind.ts']);
  });

  it('seuls les points d\'appel autorisés appellent /tour', () => {
    expect(releve.directs.sort()).toEqual(Object.keys(AUTORISES).sort());
  });

  it('aucun appel calculé ni indirect hors des tables relues', () => {
    expect(releve.indirects.filter((f) => f !== 'lib/ia/atelier.ts')).toEqual([]);
    expect(releve.calcules.filter((f) => f !== 'lib/ia/atelier.ts').sort()).toEqual(CHEMIN_CALCULE);
    for (const f of CHEMIN_CALCULE) expect(TOUR_LITTERAL.test(code(f)), `${f} : sa table de chemins contient /tour`).toBe(false);
  });

  it('tourAbonnement n\'est appelée que par la route de la fenêtre de chat, jamais par une tâche', () => {
    const appelants = lus.filter((s) => s.chemin !== 'lib/ia/chat-abonnement.ts' && /\btourAbonnement\s*\(/.test(s.src)).map((s) => s.chemin);
    expect(appelants).toEqual(['app/api/ia/chat/route.ts']);
  });

  it('les points d\'appel sont des routes d\'utilisateur, aucun cron ni minuteur n\'y touche', () => {
    for (const f of [...Object.keys(AUTORISES), 'app/api/ia/chat/route.ts']) {
      expect(f.startsWith('app/api/cron/'), f).toBe(false);
      expect(/\bset(?:Interval|Timeout)\s*\(/.test(code(f)), `${f} : minuteur`).toBe(false);
    }
    const crons = lus.filter((s) => s.chemin.startsWith('app/api/cron/') && /lib\/ia\/(?:atelier|chat-abonnement)/.test(s.src)).map((s) => s.chemin);
    expect(crons).toEqual([]);
  });
});

describe('cadre (a, d) dans l\'atelier : aucun minuteur, le binaire ne tourne que dans /tour', () => {
  const serveur = sansCommentaires(readFileSync('atelier/serveur.mjs', 'utf8'));
  const regles = sansCommentaires(readFileSync('atelier/regles.mjs', 'utf8'));

  it('aucun setInterval dans l\'atelier', () => {
    expect(/\bsetInterval\s*\(/.test(serveur + regles)).toBe(false);
  });

  it('query( (un tour du binaire) n\'apparaît que dans le traitement de /tour', () => {
    const debut = serveur.indexOf('async function tour(');
    const fin = serveur.indexOf('\nasync function ', debut + 1) === -1 ? serveur.indexOf('\nconst ROUTES', debut) : Math.min(serveur.indexOf('\nasync function ', debut + 1), serveur.indexOf('\nconst ROUTES', debut));
    expect(debut).toBeGreaterThan(0);
    const appels = [...serveur.matchAll(/\bquery\s*\(/g)].map((m) => m.index);
    expect(appels.length).toBeGreaterThan(0);
    for (const i of appels) expect(i > debut && i < fin, `query( hors de tour() à ${i}`).toBe(true);
  });

  it('le quota du dossier est mesuré avant que le binaire tourne (refus espace_plein, jamais muet)', () => {
    const debut = serveur.indexOf('async function tour(');
    const plein = serveur.indexOf('espacePlein(', debut);
    expect(plein).toBeGreaterThan(debut);
    expect(plein).toBeLessThan(serveur.indexOf('query(', debut));
    expect(serveur.slice(plein, plein + 600)).toContain("code: 'espace_plein'");
    expect(serveur).toMatch(/const QUOTA_MO = quotaAtelierMo\(\)/);
  });

  it('le gardien exige l\'intention pour /tour et vérifie le binaire au démarrage', () => {
    expect(regles).toMatch(/req\.url === '\/tour'[\s\S]{0,200}verifierIntention\(/);
    expect(serveur).toMatch(/const CONFORMITE = await verifierBinaire\(BINAIRE\)/);
    expect(serveur).toMatch(/conformite: CONFORMITE/);
  });
});
