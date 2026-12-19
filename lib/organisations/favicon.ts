/**
 * L'icône que se donne un site (Robert, 18/12 : « des icônes de ce vers quoi ça pointe »). Pour un outil sans marque connue
 * (lib/organisations/marques.ts), le plus souvent le site de l'organisation elle-même : on lit sa page une fois, quand l'opérateur pose les liens,
 * et on garde l'ADRESSE de son icône. Le navigateur du membre la charge ensuite depuis ce site, comme le lien qu'il ouvrira.
 *
 * Lecture bornée : https, hôte public (chaque adresse résolue est vérifiée), 3 redirections, 4 s, 512 Ko. Rien n'est lu : null, l'icône du type
 * d'outil prend le relais. Jamais d'exception vers l'appelant.
 */
import { lookup } from 'node:dns/promises';

import { isPublicHttpUrl } from '@/lib/security/safe-url';

const DELAI_MS = 4000;
const PAGE_MAX = 512 * 1024;
const REDIRECTIONS_MAX = 3;

type Lecteur = typeof fetch;
type Resolveur = (hote: string) => Promise<string[]>;

const resoudre: Resolveur = async (hote) => (await lookup(hote, { all: true })).map((a) => a.address);

async function hotePublic(u: URL, r: Resolveur): Promise<boolean> {
  if (u.protocol !== 'https:' || !isPublicHttpUrl(u.toString())) return false;
  try {
    const adresses = await r(u.hostname);
    return adresses.length > 0 && adresses.every((a) => isPublicHttpUrl(`https://${a.includes(':') ? `[${a}]` : a}/`));
  } catch {
    return false;
  }
}

/** GET qui suit les redirections à la main, chaque saut revérifié. */
async function lire(url: string, f: Lecteur, r: Resolveur, accepte: string): Promise<{ url: URL; res: Response } | null> {
  let u = new URL(url);
  for (let i = 0; i <= REDIRECTIONS_MAX; i++) {
    if (!(await hotePublic(u, r))) return null;
    const res = await f(u, { redirect: 'manual', signal: AbortSignal.timeout(DELAI_MS), headers: { accept: accepte, 'user-agent': 'VeridianHub/1 (icone de lien)' } });
    if (res.status >= 300 && res.status < 400) {
      const vers = res.headers.get('location');
      await res.body?.cancel().catch(() => {});
      if (!vers) return null;
      u = new URL(vers, u);
      continue;
    }
    return res.ok ? { url: u, res } : null;
  }
  return null;
}

async function texteBorne(res: Response): Promise<string> {
  const lecteur = res.body?.getReader();
  if (!lecteur) return '';
  const morceaux: Uint8Array[] = [];
  let taille = 0;
  while (taille < PAGE_MAX) {
    const { done, value } = await lecteur.read();
    if (done) break;
    morceaux.push(value);
    taille += value.byteLength;
  }
  await lecteur.cancel().catch(() => {});
  return new TextDecoder().decode(Buffer.concat(morceaux).subarray(0, PAGE_MAX));
}

const attribut = (balise: string, nom: string): string | null => {
  const m = balise.match(new RegExp(`\\s${nom}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};

/**
 * Les icônes déclarées par la page, de la meilleure à la moins bonne : SVG, puis la plus grande (apple-touch-icon compris), puis le reste.
 * Adresses absolues, https seulement.
 */
export function iconesDeLaPage(html: string, base: URL): string[] {
  const tete = html.slice(0, html.search(/<\/head>/i) >= 0 ? html.search(/<\/head>/i) : html.length);
  const trouvees: { url: string; score: number }[] = [];
  for (const balise of tete.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = (attribut(balise, 'rel') ?? '').toLowerCase().split(/\s+/);
    if (!rel.includes('icon') && !rel.includes('apple-touch-icon') && !rel.includes('shortcut')) continue;
    const href = attribut(balise, 'href');
    if (!href) continue;
    let u: URL;
    try {
      u = new URL(href.replace(/&amp;/g, '&'), base);
    } catch {
      continue;
    }
    if (u.protocol !== 'https:') continue;
    const type = (attribut(balise, 'type') ?? '').toLowerCase();
    const svg = type.includes('svg') || u.pathname.toLowerCase().endsWith('.svg');
    const tailles = (attribut(balise, 'sizes') ?? '').match(/\d+/);
    trouvees.push({ url: u.toString(), score: svg ? 10_000 : tailles ? Number(tailles[0]) : rel.includes('apple-touch-icon') ? 180 : 16 });
  }
  return Array.from(new Map(trouvees.sort((a, b) => b.score - a.score).map((t) => [t.url, t])).keys());
}

/** L'adresse de l'icône du site visé, vérifiée (elle répond, et c'est une image), ou null. */
export async function iconeDuSite(url: string, f: Lecteur = fetch, r: Resolveur = resoudre): Promise<string | null> {
  try {
    const page = await lire(url, f, r, 'text/html');
    const candidates: string[] = [];
    if (page && (page.res.headers.get('content-type') ?? '').includes('html')) candidates.push(...iconesDeLaPage(await texteBorne(page.res), page.url));
    else await page?.res.body?.cancel().catch(() => {});
    candidates.push(new URL('/favicon.ico', url).toString());
    for (const c of candidates.slice(0, 4)) {
      const image = await lire(c, f, r, 'image/*');
      if (!image) continue;
      const type = image.res.headers.get('content-type') ?? '';
      await image.res.body?.cancel().catch(() => {});
      if (type.startsWith('image/')) return c;
    }
    return null;
  } catch {
    return null;
  }
}
