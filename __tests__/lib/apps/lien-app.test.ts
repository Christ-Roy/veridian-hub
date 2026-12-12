import { expect, it } from 'vitest';

import { entreeOidc, lienApp } from '@/lib/apps/lien-app';

const env = { CRM_API_URL: 'https://crm.test/', NOTIFUSE_API_URL: 'https://mail.test', NEXT_PUBLIC_PROSPECTION_URL: 'https://atlas.test' } as never;
it.each([
  ['crm', 'https://crm.test/'],
  ['notifuse', 'https://mail.test/console/'],
  ['prospection', 'https://atlas.test/'],
])('%s passe par le rebond, sans jeton', (cle, cible) => expect(lienApp(cle, env)).toBe(`/login?next=${encodeURIComponent(cible)}`));
it('app non branchée, ou inconnue : aucun lien', () => expect([lienApp('academy', env), lienApp('x', env)]).toEqual([null, null]));

// VER-275 : une app listée dans APPS_OIDC s'ouvre à son entrée OIDC ; retirée de la liste, elle retombe sur le rebond.
it('APPS_OIDC : Mail et Prospection ouvrent leur entrée OIDC, le CRM reste au rebond', () => {
  const e = { ...(env as object), APPS_OIDC: 'notifuse, prospection' } as never;
  expect(lienApp('notifuse', e)).toBe('https://mail.test/veridian/oidc/start?prompt=none');
  expect(lienApp('prospection', e)).toBe('https://atlas.test/');
  expect(lienApp('crm', e)).toBe(`/login?next=${encodeURIComponent('https://crm.test/')}`);
});
it('APPS_OIDC vide ou absent : le rebond partout', () => {
  expect(lienApp('notifuse', { ...(env as object), APPS_OIDC: '' } as never)).toBe(`/login?next=${encodeURIComponent('https://mail.test/console/')}`);
});

it('APPS_OIDC : une app à espace (Academy, CRM) passe par le Hub, qui assure l\'espace puis ouvre son entrée OIDC (12/12)', () => {
  const e = { ...(env as object), ACADEMY_API_URL: 'https://academy.test/', CRM_API_URL: 'https://crm.test', APPS_OIDC: 'academy,crm' } as never;
  expect(lienApp('academy', e)).toBe('/login?next=https%3A%2F%2Facademy.test%2F');
  expect(lienApp('crm', e)).toBe('/login?next=https%3A%2F%2Fcrm.test%2F');
  expect(entreeOidc('academy', e)).toBe('https://academy.test/');
  expect(entreeOidc('crm', e)).toBe('https://crm.test/welcome');
});
