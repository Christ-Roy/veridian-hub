/**
 * Un outil d'organisation a la MÊME icône partout (Robert, 18/12) : carte du tableau de bord et sélecteur d'apps, la marque visée d'abord.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { IconeOutil } from '@/app/dashboard/components/IconeOutil';
import { OutilsExternes } from '@/app/dashboard/components/OutilsExternes';
import { SelecteurApps } from '@/app/dashboard/components/SelecteurApps';
import type { LienVu } from '@/lib/organisations/liens';

const LIENS: LienVu[] = [
  { id: '1', nom: 'ERP (Dolibarr)', url: 'https://animalservicesdistribution.fr/doli26/custom/ssoasd/start.php', description: null, icone: 'erp', acces: 'tous', imageUrl: null },
  { id: '2', nom: 'Webmail', url: 'https://mail.infomaniak.com/', description: null, icone: 'mail', acces: 'tous', imageUrl: null },
  { id: '3', nom: 'Boutique en ligne', url: 'https://www.animal-services-distribution.com/boutique/', description: null, icone: 'site', acces: 'tous', imageUrl: 'https://www.animal-services-distribution.com/boutique/icon.png' },
  { id: '4', nom: 'Back-office de la boutique', url: 'https://medusa.animal-services-distribution.com/app', description: null, icone: 'autre', acces: 'admins', imageUrl: null },
  { id: '5', nom: 'Stripe', url: 'https://dashboard.stripe.com/', description: null, icone: 'stripe', acces: 'admins', imageUrl: null },
];
const ATTENDU = ['dolibarr', 'infomaniak', 'site', 'medusa', 'stripe'];

describe('IconeOutil', () => {
  it('carte du tableau de bord et sélecteur d\'apps : la même icône pour chacun des cinq outils d\'ASD', () => {
    const { container: cartes, unmount } = render(<OutilsExternes organisations={[{ tenantId: 't', nom: 'Animal Services Distribution', liens: LIENS }]} />);
    expect([...cartes.querySelectorAll('[data-marque]')].map((e) => e.getAttribute('data-marque'))).toEqual(ATTENDU);
    unmount();
    const { container: menu } = render(<SelecteurApps apps={[]} outils={LIENS.map((l) => ({ id: l.id, nom: l.nom, href: l.url, icone: l.icone, imageUrl: l.imageUrl }))} />);
    fireEvent.click(screen.getByRole('button', { name: /Changer d'application/ }));
    expect([...menu.querySelectorAll('[data-marque]')].map((e) => e.getAttribute('data-marque'))).toEqual(ATTENDU);
  });
  it('une marque : son logo SVG sur sa couleur officielle', () => {
    const { container } = render(<IconeOutil url="https://dashboard.stripe.com/" icone="stripe" />);
    const tuile = container.querySelector('[data-marque="stripe"]') as HTMLElement;
    expect(tuile.style.backgroundColor).toMatch(/^(#635bff|rgb\(99, 91, 255\))$/i);
    expect(tuile.querySelector('svg path')?.getAttribute('d')).toMatch(/^M/);
  });
  it('l\'icône du site qui ne charge plus laisse place à celle du type, jamais une image cassée', () => {
    const { container } = render(<IconeOutil url="https://www.exemple.fr/" icone="site" imageUrl="https://www.exemple.fr/icon.png" />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-marque="type"] svg')).toBeTruthy();
  });
});
