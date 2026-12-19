/**
 * Garde CASA (ASVS V2.1, V8.3 : mot de passe jamais en URL) : le formulaire de connexion déclare `method="post"`.
 *
 * Sans attribut `method`, un navigateur qui n'a pas encore hydraté le formulaire (JS absent, bloqué, en cours de chargement)
 * l'envoie en GET : mot de passe et e-mail se retrouvent dans l'URL, donc dans l'historique, les journaux de proxy et les
 * journaux du Hub. Constat VER-292 : la sonde ZAP (staging et prod) a soumis `/login?email=…&password=…`.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(join(__dirname, '..', '..', 'components', 'auth', 'LoginForm.tsx'), 'utf8');

describe('LoginForm — mot de passe jamais en GET (CASA, VER-292)', () => {
  it('le <form> de connexion déclare method="post"', () => {
    const balise = source.match(/<form\b[^>]*>/);
    expect(balise, 'aucun <form> trouvé dans LoginForm.tsx').not.toBeNull();
    expect(balise![0]).toMatch(/method="post"/);
  });
});
