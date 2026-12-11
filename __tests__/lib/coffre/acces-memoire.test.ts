// @vitest-environment node
// Garde de rôle et d'espace (VER-284) sur le port en mémoire : un membre lit, n'écrit pas ; un non-membre ou un espace
// suspendu n'existe pas pour la personne.
import { describe, expect, it } from 'vitest';

import { accesOrganisation } from '@/lib/coffre/acces';
import { memoire } from '@/lib/coffre/magasin-memoire';

const T = '11111111-1111-4111-8111-111111111111';
const S = '22222222-2222-4222-8222-222222222222';
const e = memoire({
  espaces: [{ id: T, statut: 'actif' }, { id: S, statut: 'suspendu' }],
  membres: [
    { tenantId: T, hubUserId: 'membre', role: 'member' },
    { tenantId: T, hubUserId: 'admin', role: 'admin' },
    { tenantId: T, hubUserId: 'proprio', role: 'owner' },
    { tenantId: S, hubUserId: 'admin', role: 'admin' },
  ],
}).ports.espaces;

describe('coffre : accès par rôle', () => {
  it('un membre lit mais n\'écrit pas', async () => {
    expect(await accesOrganisation(e, 'membre', 'm@x.fr', T, false)).toMatchObject({ role: 'member' });
    expect((await accesOrganisation(e, 'membre', 'm@x.fr', T, true)).status).toBe(403);
  });

  it('un admin ou un propriétaire écrit', async () => {
    expect(await accesOrganisation(e, 'admin', 'a@x.fr', T, true)).toMatchObject({ role: 'admin' });
    expect(await accesOrganisation(e, 'proprio', 'p@x.fr', T, true)).toMatchObject({ role: 'owner' });
  });

  it('un non-membre, un espace suspendu et un identifiant mal formé ne voient rien', async () => {
    expect((await accesOrganisation(e, 'inconnu', 'i@x.fr', T, false)).status).toBe(404);
    expect((await accesOrganisation(e, 'admin', 'a@x.fr', S, false)).status).toBe(404);
    expect((await accesOrganisation(e, 'admin', 'a@x.fr', 'pas-un-uuid', false)).status).toBe(400);
  });
});
