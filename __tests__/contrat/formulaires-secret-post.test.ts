/**
 * Garde CASA 2.1.1 (ASVS V2.1, V8.3) : un mot de passe ou un secret ne part jamais dans l'URL.
 *
 * Un <form> sans `method` part en GET tant que React ne l'a pas hydraté (JS lent, bloqué, absent) : le secret finit dans
 * l'historique, les journaux de proxy et ceux du Hub. VER-292 l'a vu sur /login, le scan ZAP actif du 19/12 (VER-298) sur
 * /signup. Classe fermée : tout fichier qui affiche un champ secret écrit `<form method="post"` sur CHAQUE formulaire.
 */
import { describe, expect, it } from 'vitest';

import { code, parcourir } from './source';

const SECRET = /type="password"|<PasswordInput\b/;
const fichiers = [...parcourir('app'), ...parcourir('components')].filter((f) => f.endsWith('.tsx') && SECRET.test(code(f)));

describe('formulaires à secret : jamais en GET', () => {
  it('la garde voit les formulaires à secret connus (auto-test)', () => {
    expect(fichiers).toEqual(expect.arrayContaining(['components/auth/LoginForm.tsx', 'components/auth/SignupForm.tsx']));
  });

  it.each(fichiers)('%s : chaque <form déclare method="post" en premier attribut', (f) => {
    const formulaires = code(f).match(/<form(?![\w-])[^]{0,40}/g) ?? [];
    for (const balise of formulaires) expect(balise).toMatch(/^<form\s+method="post"/);
  });
});
