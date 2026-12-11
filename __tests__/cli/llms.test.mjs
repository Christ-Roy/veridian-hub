// public/llms.txt : la marche à suivre pour un agent. Chaque commande `veridian …` qu'il cite doit exister dans la CLI servie.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

function aide() {
  return new Promise((ok, ko) => {
    execFile(process.execPath, [join(RACINE, 'public', 'cli', 'veridian.mjs'), 'help'], (err, stdout) => {
      if (err) ko(err);
      else ok(stdout);
    });
  });
}

test('llms.txt existe, parle en français et renvoie à la phrase à coller', async () => {
  const txt = await readFile(join(RACINE, 'public', 'llms.txt'), 'utf8');
  assert.match(txt, /Installe le kit Veridian : lis https:\/\/app\.veridian\.site\/llms\.txt/);
  assert.match(txt, /veridian login/);
  assert.match(txt, /veridian whoami/);
  assert.match(txt, /veridian kit install/);
  assert.match(txt, /Claude Code/);
});

test('llms.txt ne cite aucun secret ni jeton', async () => {
  const txt = await readFile(join(RACINE, 'public', 'llms.txt'), 'utf8');
  assert.doesNotMatch(txt, /mcp[ts]_[A-Za-z0-9]/);
});

test('chaque commande veridian citée dans llms.txt existe dans la CLI servie', async () => {
  const txt = await readFile(join(RACINE, 'public', 'llms.txt'), 'utf8');
  const cite = [...txt.matchAll(/\bveridian ([a-z]+)(?: ([a-z]+))?/g)].map((m) => [m[1], m[2]].filter(Boolean).join(' '));
  assert.ok(cite.length >= 4, `trop peu de commandes citées : ${cite.join(', ')}`);
  const sortieAide = await aide();
  for (const c of new Set(cite)) {
    // Les mots de liaison (« veridian est », « veridian peut ») ne sont pas des commandes : on exige qu'ils soient dans l'aide.
    const mots = c.split(' ');
    for (const mot of mots) {
      assert.match(sortieAide, new RegExp(`\\b${mot}\\b`), `« veridian ${c} » cité dans llms.txt, absent de l'aide de la CLI`);
    }
  }
});

test('llms.txt ne cite que les commandes de la liste, pas de nom inventé', async () => {
  const txt = await readFile(join(RACINE, 'public', 'llms.txt'), 'utf8');
  const connues = new Set(['login', 'whoami', 'logout', 'jeton', 'kit', 'chercher', 'help', 'install', 'update', 'notifuse', 'crm', 'prospection', 'analytics', 'academy', 'builder', 'hub', '--hub']);
  for (const m of txt.matchAll(/\bveridian ([a-z-]+)/g)) {
    assert.ok(connues.has(m[1]), `commande inconnue citée : veridian ${m[1]}`);
  }
});
