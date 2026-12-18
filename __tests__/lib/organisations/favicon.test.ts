// @vitest-environment node
/** L'icône que se donne un site : la meilleure déclarée, vérifiée, jamais sur une adresse privée. Aucun appel réseau : lecteur et DNS doublés. */
import { describe, expect, it, vi } from 'vitest';

import { iconeDuSite, iconesDeLaPage } from '@/lib/organisations/favicon';

const PAGE_ASD = `<!doctype html><html><head><title>Croc&Nat</title>
<link rel="icon" href="/boutique/icon.png?4d25b3f89fd5acb5" type="image/png" sizes="180x180"/>
<link rel="apple-touch-icon" href="/boutique/apple-icon.png?4d25b3f89fd5acb5" type="image/png" sizes="180x180"/>
<link rel="stylesheet" href="/x.css"></head><body><link rel="icon" href="/corps.png"></body></html>`;

const reponse = (status: number, type: string, corps = '', location?: string) =>
  new Response(status >= 300 && status < 400 ? null : corps, { status, headers: { 'content-type': type, ...(location ? { location } : {}) } });

const publicDns = vi.fn(async () => ['203.0.113.10']);

describe('iconesDeLaPage', () => {
  it('la page de la boutique ASD : ses icônes de la tête, absolues, dans l\'ordre ; rien du corps, ni feuille de style', () => {
    const l = iconesDeLaPage(PAGE_ASD, new URL('https://www.animal-services-distribution.com/boutique/'));
    expect(l[0]).toBe('https://www.animal-services-distribution.com/boutique/icon.png?4d25b3f89fd5acb5');
    expect(l).toHaveLength(2);
    expect(l.join()).not.toMatch(/corps|x\.css/);
  });
  it('un SVG passe devant, un http est écarté', () => {
    const l = iconesDeLaPage('<head><link rel="icon" href="/a.png" sizes="32x32"><link rel="icon" href="/b.svg"><link rel="icon" href="http://x.fr/c.png" sizes="512x512"></head>', new URL('https://s.fr/'));
    expect(l).toEqual(['https://s.fr/b.svg', 'https://s.fr/a.png']);
  });
});

describe('iconeDuSite', () => {
  it('lit la page, vérifie que l\'icône est une image, rend son adresse', async () => {
    const f = vi.fn(async (u: URL | string) => (String(u).endsWith('/boutique/') ? reponse(200, 'text/html; charset=utf-8', PAGE_ASD) : reponse(200, 'image/png', 'png')));
    expect(await iconeDuSite('https://www.animal-services-distribution.com/boutique/', f as never, publicDns)).toBe('https://www.animal-services-distribution.com/boutique/icon.png?4d25b3f89fd5acb5');
  });
  it('une icône qui rend du HTML (page 404 habillée) est écartée ; à défaut de tout, null', async () => {
    const f = vi.fn(async (u: URL | string) => (String(u).endsWith('/boutique/') ? reponse(200, 'text/html', PAGE_ASD) : reponse(200, 'text/html', '<html>404</html>')));
    expect(await iconeDuSite('https://www.animal-services-distribution.com/boutique/', f as never, publicDns)).toBeNull();
  });
  it('jamais une adresse privée : ni l\'hôte résolu, ni une redirection vers l\'intérieur', async () => {
    const f = vi.fn(async () => reponse(200, 'image/png', 'png'));
    expect(await iconeDuSite('https://erp.exemple.fr/', f as never, async () => ['10.0.0.5'])).toBeNull();
    expect(f).not.toHaveBeenCalled();
    const vers = vi.fn(async (u: URL | string) => (String(u).startsWith('https://erp.exemple.fr') ? reponse(302, 'text/html', '', 'https://localhost/favicon.ico') : reponse(200, 'image/png', 'png')));
    expect(await iconeDuSite('https://erp.exemple.fr/', vers as never, publicDns)).toBeNull();
    expect(vers.mock.calls.map(([u]) => String(u)).join()).not.toMatch(/localhost/);
  });
  it('un site injoignable ne lève rien', async () => {
    expect(await iconeDuSite('https://erp.exemple.fr/', (async () => { throw new Error('ECONNREFUSED'); }) as never, publicDns)).toBeNull();
  });
});
