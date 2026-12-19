// CLI `veridian` : commandes par app (liste, description, exécution) et `kit install` / `kit update`.
// Lancé par `node --test __tests__/cli/` (pas vitest : le fichier n'est pas un test vitest). Une fausse porte MCP
// tourne en local ; le CLI est lancé en processus fils avec un HOME jetable. Aucun réseau réel.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, rm, stat, readdir, lstat, readlink, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLI = join(RACINE, 'public', 'cli', 'veridian.mjs');
const JETON = 'mcpt_JETONDETEST0123456789';

// Catalogue factice : deux apps, des outils aux descriptions connues.
const OUTILS = {
  notifuse: [
    { nom: 'notifuse.contacts_lister', description: 'Liste les contacts du workspace' },
    { nom: 'notifuse.campagne_envoyer', description: 'Envoie une campagne' },
  ],
  crm: [{ nom: 'crm.api_lire', description: 'Lit une ressource du CRM' }],
};
const PARAMS = {
  type: 'object',
  properties: { limit: { type: 'integer', description: 'Nombre maximum de lignes' } },
  required: [],
};

// Organisations de la personne (hub.mon_compte) : l'id est celui de l'en-tête X-Veridian-Org.
const ORG_P = '97bca36b-7881-47ae-83e4-d3e47c4ecebf';
const ESPACES = [
  { id: ORG_P, nom: 'La Maison de la Plomberie', slug: 'guilhemjacquet', role: 'admin' },
  { id: '22222222-2222-4222-8222-222222222222', nom: 'Robert Brunon', slug: 'robertbrunon', role: 'owner' },
  // Deux organisations au même début d'identifiant : un préfixe qui ne départage pas est refusé (13/12).
  { id: 'abcdef12-1111-4111-8111-111111111111', nom: 'Jumelle A', slug: 'jumelle-a', role: 'member' },
  { id: 'abcdef12-2222-4222-8222-222222222222', nom: 'Jumelle B', slug: 'jumelle-b', role: 'member' },
];
let echanges = []; // corps des POST /api/oauth/token
let CLI_SERVIE = ''; // ce que sert GET /cli/veridian.mjs

let hub; // serveur factice
let url;
let appels = []; // requêtes reçues, pour les assertions
let tmp;
let home;

function repondre(res, corps, statut = 200) {
  res.writeHead(statut, { 'content-type': 'application/json' });
  res.end(JSON.stringify(corps));
}

function texteOutil(obj) {
  return { content: [{ type: 'text', text: JSON.stringify(obj) }] };
}

function traiterRpc(msg) {
  const p = msg.params ?? {};
  const a = p.arguments ?? {};
  if (p.name === 'chercher_outils') {
    const app = a.app;
    const liste = Object.entries(OUTILS)
      .filter(([k]) => !app || k === app)
      .flatMap(([, v]) => v)
      .slice(0, a.tous && app ? undefined : 10)
      .map((o) => ({ nom: o.nom, description: o.description, ...(a.tous && app ? { parametres: PARAMS, annotations: { readOnlyHint: o.nom.endsWith('lister') } } : {}) }));
    return texteOutil({ outils: liste, apps: ['hub', ...Object.keys(OUTILS)] });
  }
  if (p.name === 'decrire_outil') {
    const trouve = Object.values(OUTILS).flat().find((o) => o.nom === a.nom);
    if (!trouve) return { content: [{ type: 'text', text: `Outil inconnu : ${a.nom}.` }], isError: true };
    return texteOutil({ nom: trouve.nom, description: trouve.description, parametres: PARAMS });
  }
  if (p.name === 'executer_outil') {
    if (a.nom === 'hub.mon_compte') return texteOutil({ espaces: ESPACES });
    if (a.nom === 'notifuse.erreur') {
      return { content: [{ type: 'text', text: 'Échec de notifuse.erreur : erreur interne.' }], isError: true };
    }
    return texteOutil({ recu: { nom: a.nom, arguments: a.arguments ?? {}, espace: a.espace ?? null } });
  }
  return { content: [{ type: 'text', text: 'inconnu' }], isError: true };
}

before(async () => {
  hub = createServer((req, res) => {
    let corps = '';
    req.on('data', (c) => (corps += c));
    req.on('end', () => {
      if (req.url === '/cli/veridian.mjs' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/javascript' });
        return res.end(CLI_SERVIE);
      }
      if (req.url === '/api/oauth/token' && req.method === 'POST') {
        const f = Object.fromEntries(new URLSearchParams(corps));
        echanges.push(f);
        if (f.veridian_org === '33333333-3333-4333-8333-333333333333') return repondre(res, { error: 'invalid_target', error_description: 'organisation non ouverte à ce compte pour cette application' }, 400);
        return repondre(res, { access_token: 'eyJ.jeton.app', token_type: 'Bearer', expires_in: 900 });
      }
      if (req.url !== '/api/mcp' || req.method !== 'POST') return repondre(res, { error: 'introuvable' }, 404);
      if (req.headers.authorization !== `Bearer ${JETON}`) return repondre(res, { error: 'invalid_token' }, 401);
      const msg = JSON.parse(corps);
      appels.push(msg);
      repondre(res, { jsonrpc: '2.0', id: msg.id, result: traiterRpc(msg) });
    });
  });
  await new Promise((r) => hub.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${hub.address().port}`;
});

after(() => hub.close());

beforeEach(async () => {
  appels = [];
  echanges = [];
  tmp = await mkdtemp(join(tmpdir(), 'veridian-cli-'));
  home = join(tmp, 'home');
  await mkdir(join(home, '.config', 'veridian'), { recursive: true });
  // Cache de `veridian login` : jeton valable longtemps, pas de renouvellement pendant le test.
  await writeFile(
    join(home, '.config', 'veridian', 'credentials.json'),
    JSON.stringify({
      hub: url,
      client_id: 'veridian-cli',
      access_token: JETON,
      refresh_token: 'mcpr_FAUX',
      access_expires_at: new Date(Date.now() + 3600_000).toISOString(),
      scope: 'veridian',
    }),
    { mode: 0o600 },
  );
});

function veridian(args, { sansCache = false } = {}) {
  if (sansCache) return rm(join(home, '.config', 'veridian'), { recursive: true, force: true }).then(() => lancer(args));
  return lancer(args);
}

function lancer(args) {
  return new Promise((resolveP) => {
    execFile(
      process.execPath,
      [CLI, ...args],
      { env: { ...process.env, HOME: home, VERIDIAN_HUB: '' }, timeout: 20000 },
      (err, stdout, stderr) => {
        resolveP({ code: err ? err.code ?? 1 : 0, stdout, stderr });
      },
    );
  });
}

describe('commandes par app', () => {
  test('veridian <app> liste les outils de l\'app', async () => {
    const r = await veridian(['notifuse']);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /notifuse\.contacts_lister/);
    assert.match(r.stdout, /notifuse\.campagne_envoyer/);
    assert.doesNotMatch(r.stdout, /crm\.api_lire/);
  });

  test('veridian docs <app> : la référence de l\'app en Markdown, chaque outil et ses paramètres (15/12)', async () => {
    const r = await veridian(['docs', 'notifuse']);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /^# notifuse : référence des outils/m);
    assert.match(r.stdout, /## `contacts_lister` \(lecture\)/);
    assert.match(r.stdout, /## `campagne_envoyer` \(écriture\)/);
    assert.match(r.stdout, /\| `--limit` \| integer \| Nombre maximum de lignes \|/);
    assert.doesNotMatch(r.stdout, /crm\.api_lire/);
  });

  test('veridian docs : les apps du compte et leur nombre d\'outils ; app inconnue refusée en code 2', async () => {
    const r = await veridian(['docs']);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /\*\*notifuse\*\* : 2 outils/);
    assert.match(r.stdout, /\*\*crm\*\* : 1 outils/);
    const inconnue = await veridian(['docs', 'jeu']);
    assert.equal(inconnue.code, 2);
    assert.match(inconnue.stderr, /app inconnue/);
  });

  test('veridian <app> <outil> --help décrit l\'outil et ses paramètres', async () => {
    const r = await veridian(['notifuse', 'contacts_lister', '--help']);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /Liste les contacts du workspace/);
    assert.match(r.stdout, /limit/);
    assert.match(r.stdout, /Nombre maximum de lignes/);
    assert.equal(appels.at(-1).params.name, 'decrire_outil');
    assert.equal(appels.at(-1).params.arguments.nom, 'notifuse.contacts_lister');
  });

  test('veridian <app> <outil> --cle valeur exécute avec les arguments typés et imprime le JSON', async () => {
    const r = await veridian(['notifuse', 'contacts_lister', '--limit', '2', '--espace', 'acme']);
    assert.equal(r.code, 0, r.stderr);
    const sortie = JSON.parse(r.stdout);
    assert.equal(sortie.recu.nom, 'notifuse.contacts_lister');
    assert.deepEqual(sortie.recu.arguments, { limit: 2 });
    assert.equal(sortie.recu.espace, 'acme');
  });

  test('un JSON entre apostrophes sert d\'arguments', async () => {
    const r = await veridian(['notifuse', 'contacts_lister', '{"limit":5,"tags":["a"]}']);
    assert.equal(r.code, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout).recu.arguments, { limit: 5, tags: ['a'] });
  });

  test('une erreur d\'outil sort en code 1 avec un message en français sur stderr', async () => {
    const r = await veridian(['notifuse', 'erreur']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /Échec de notifuse\.erreur/);
    assert.equal(r.stdout, '');
  });

  test('un argument sans valeur ni JSON est refusé en français', async () => {
    const r = await veridian(['notifuse', 'contacts_lister', 'bizarre']);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /argument inattendu/);
  });

  test('sans connexion, le message dit de lancer veridian login', async () => {
    const r = await veridian(['notifuse'], { sansCache: true });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /veridian login/);
  });

  test('veridian chercher <besoin> transmet le besoin à la porte', async () => {
    const r = await veridian(['chercher', 'campagne']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(appels.at(-1).params.arguments.besoin, 'campagne');
  });
});

describe('veridian kit install', () => {
  const SKILLS = () => join(home, '.agents', 'skills');

  test('crée la skill d\'entrée et une skill par app, sans aucun secret', async () => {
    const r = await veridian(['kit', 'install']);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(existsSync(join(SKILLS(), 'veridian', 'SKILL.md')));
    assert.ok(existsSync(join(SKILLS(), 'veridian-notifuse', 'SKILL.md')));
    assert.ok(existsSync(join(SKILLS(), 'veridian-crm', 'SKILL.md')));
    const texte = await readFile(join(SKILLS(), 'veridian-notifuse', 'SKILL.md'), 'utf8');
    assert.match(texte, /^---\nname: veridian-notifuse\ndescription: /);
    assert.match(texte, /contacts_lister/);
    // Aucun secret dans ~/.agents : ni le jeton, ni son préfixe.
    for (const f of await tousLesFichiers(join(home, '.agents'))) {
      const c = await readFile(f, 'utf8');
      assert.doesNotMatch(c, /mcpt_|mcpr_/, f);
    }
  });

  test('deux installations de suite : aucune réécriture, aucun .bak créé', async () => {
    await veridian(['kit', 'install']);
    const avant = await etats(join(home, '.agents'));
    const r = await veridian(['kit', 'install']);
    assert.equal(r.code, 0, r.stderr);
    const apres = await etats(join(home, '.agents'));
    assert.deepEqual(apres, avant);
    assert.equal((await tousLesFichiers(home)).filter((f) => f.endsWith('.bak')).length, 0);
  });

  test('kit update relance proprement après une app fermée : sa skill disparaît', async () => {
    await veridian(['kit', 'install']);
    delete OUTILS.crm;
    try {
      const r = await veridian(['kit', 'update']);
      assert.equal(r.code, 0, r.stderr);
      assert.equal(existsSync(join(SKILLS(), 'veridian-crm')), false);
      assert.ok(existsSync(join(SKILLS(), 'veridian-notifuse', 'SKILL.md')));
    } finally {
      OUTILS.crm = [{ nom: 'crm.api_lire', description: 'Lit une ressource du CRM' }];
    }
  });

  test('Claude Code détecté : lien skills vers ~/.agents, config MCP ajoutée sans effacer les autres serveurs, .bak créé', async () => {
    await mkdir(join(home, '.claude'), { recursive: true });
    const originel = { numStartups: 3, mcpServers: { autre: { type: 'http', url: 'https://autre.example/mcp' } } };
    await writeFile(join(home, '.claude.json'), JSON.stringify(originel));
    const r = await veridian(['kit', 'install']);
    assert.equal(r.code, 0, r.stderr);
    const lien = join(home, '.claude', 'skills', 'veridian-notifuse');
    assert.equal((await lstat(lien)).isSymbolicLink(), true);
    assert.equal(await readlink(lien), join(home, '.agents', 'skills', 'veridian-notifuse'));
    const conf = JSON.parse(await readFile(join(home, '.claude.json'), 'utf8'));
    assert.deepEqual(conf.mcpServers.veridian, { type: 'http', url: `${url}/api/mcp` });
    assert.deepEqual(conf.mcpServers.autre, originel.mcpServers.autre);
    assert.equal(conf.numStartups, 3);
    const sauvegarde = JSON.parse(await readFile(join(home, '.claude.json.bak'), 'utf8'));
    assert.deepEqual(sauvegarde, originel);
  });

  test('Codex détecté : bloc [mcp_servers.veridian] ajouté, autres tables gardées, .bak créé', async () => {
    await mkdir(join(home, '.codex'), { recursive: true });
    const originel = '[mcp_servers.autre]\nurl = "https://autre.example/mcp"\n';
    await writeFile(join(home, '.codex', 'config.toml'), originel);
    const r = await veridian(['kit', 'install']);
    assert.equal(r.code, 0, r.stderr);
    const toml = await readFile(join(home, '.codex', 'config.toml'), 'utf8');
    assert.match(toml, /\[mcp_servers\.autre\]/);
    assert.match(toml, /\[mcp_servers\.veridian\]\nurl = "http:\/\/127\.0\.0\.1:\d+\/api\/mcp"/);
    assert.equal(await readFile(join(home, '.codex', 'config.toml.bak'), 'utf8'), originel);
    // Un second passage ne duplique pas le bloc.
    await veridian(['kit', 'install']);
    const deux = await readFile(join(home, '.codex', 'config.toml'), 'utf8');
    assert.equal(deux.match(/\[mcp_servers\.veridian\]/g).length, 1);
  });

  test('Gemini CLI détecté : mcpServers.veridian avec httpUrl, autres serveurs gardés', async () => {
    await mkdir(join(home, '.gemini'), { recursive: true });
    await writeFile(join(home, '.gemini', 'settings.json'), JSON.stringify({ theme: 'x', mcpServers: { autre: { httpUrl: 'https://autre.example/mcp' } } }));
    const r = await veridian(['kit', 'install']);
    assert.equal(r.code, 0, r.stderr);
    const conf = JSON.parse(await readFile(join(home, '.gemini', 'settings.json'), 'utf8'));
    assert.deepEqual(conf.mcpServers.veridian, { httpUrl: `${url}/api/mcp` });
    assert.equal(conf.mcpServers.autre.httpUrl, 'https://autre.example/mcp');
    assert.equal(conf.theme, 'x');
  });

  test('Cursor détecté : aucune écriture (doc officielle non vérifiée), et la CLI le dit', async () => {
    await mkdir(join(home, '.cursor'), { recursive: true });
    const r = await veridian(['kit', 'install']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(existsSync(join(home, '.cursor', 'mcp.json')), false);
    assert.match(r.stdout, /Cursor.*non vérifié/);
  });

  test('aucun harnais : les skills sont écrites, aucune config créée, la CLI le dit', async () => {
    const r = await veridian(['kit', 'install']);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(existsSync(join(home, '.agents', 'skills', 'veridian', 'SKILL.md')));
    assert.equal(existsSync(join(home, '.claude.json')), false);
    assert.equal(existsSync(join(home, '.codex')), false);
    assert.equal(existsSync(join(home, '.gemini')), false);
    assert.match(r.stdout, /aucun harnais détecté/i);
  });

  test('sans connexion, kit install refuse et ne touche à rien', async () => {
    const r = await veridian(['kit', 'install'], { sansCache: true });
    assert.equal(r.code, 1);
    assert.match(r.stderr, /veridian login/);
    assert.equal(existsSync(join(home, '.agents')), false);
  });
});

async function tousLesFichiers(dir) {
  if (!existsSync(dir)) return [];
  const sortie = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) sortie.push(...(await tousLesFichiers(p)));
    else if (e.isFile()) sortie.push(p);
  }
  return sortie;
}

async function etats(dir) {
  const out = {};
  for (const f of await tousLesFichiers(dir)) {
    const s = await stat(f);
    out[f] = `${s.size}:${s.mtimeMs}:${await readFile(f, 'utf8')}`;
  }
  return out;
}

describe('--org : viser une de ses organisations (en-tête standard X-Veridian-Org, 13/12)', () => {
  test('outil d\'app : --org <nom> devient l\'espace = id de l\'organisation', async () => {
    const r = await veridian(['notifuse', 'contacts_lister', '--org', 'la maison de la plomberie']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(JSON.parse(r.stdout).recu.espace, ORG_P);
  });

  test('organisation inconnue : refus en code 2, avec la liste des siennes, sans appel d\'outil', async () => {
    const r = await veridian(['notifuse', 'contacts_lister', '--org', 'Autre Société']);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /pas membre.*La Maison de la Plomberie/);
    assert.equal(appels.filter((m) => m.params?.arguments?.nom === 'notifuse.contacts_lister').length, 0);
  });

  test('--org et --espace ensemble : refus', async () => {
    const r = await veridian(['notifuse', 'contacts_lister', '--org', ORG_P, '--espace', 'acme']);
    assert.equal(r.code, 2);
  });

  test('jeton --org <slug> : l\'échange porte veridian_org = id, et la CLI dit l\'en-tête à joindre', async () => {
    const r = await veridian(['jeton', 'notifuse', '--org', 'guilhemjacquet']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.stdout.trim(), 'eyJ.jeton.app');
    assert.equal(echanges.at(-1).veridian_org, ORG_P);
    assert.match(r.stderr, new RegExp(`X-Veridian-Org: ${ORG_P}`));
  });

  test('jeton --org <id> : envoyé tel quel, le Hub tranche ; refusé → code 1 et la raison du Hub', async () => {
    const r = await veridian(['jeton', 'notifuse', '--org', '33333333-3333-4333-8333-333333333333']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /organisation non ouverte/);
  });

  test('jeton --org <préfixe de 8 caractères> : résolu en id complet (13/12 : « 97bca36b » sortait en code 2)', async () => {
    const r = await veridian(['jeton', 'notifuse', '--org', '97bca36b']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(echanges.at(-1).veridian_org, ORG_P);
  });

  test('préfixe ambigu : refus en code 2 avec les candidats ; préfixe trop court (< 8) : inconnu', async () => {
    const r = await veridian(['jeton', 'notifuse', '--org', 'abcdef12']);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /ambigu/);
    assert.doesNotMatch(r.stderr, /pas membre/);
    assert.match(r.stderr, /abcdef12-1111.*abcdef12-2222|abcdef12-2222.*abcdef12-1111/);
    assert.equal(echanges.length, 0);
    const court = await veridian(['jeton', 'notifuse', '--org', '97bca3']);
    assert.equal(court.code, 2);
  });

  test('sans --org : aucun veridian_org, l\'espace par défaut', async () => {
    const r = await veridian(['jeton', 'notifuse']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(echanges.at(-1).veridian_org, undefined);
  });
});

describe('veridian maj : la CLI se remplace par la version servie', () => {
  test('version différente : le fichier lancé est remplacé, exécutable ; la seconde fois, déjà à jour', async () => {
    const copie = join(tmp, 'veridian');
    const actuelle = await readFile(CLI, 'utf8');
    await writeFile(copie, actuelle, { mode: 0o755 });
    CLI_SERVIE = `${actuelle}\n// version servie de test\n`;
    const lancerCopie = () => new Promise((ok) => execFile(process.execPath, [copie, 'maj'], { env: { ...process.env, HOME: home, VERIDIAN_HUB: '' }, timeout: 20000 }, (err, stdout, stderr) => ok({ code: err ? err.code ?? 1 : 0, stdout, stderr })));
    const r = await lancerCopie();
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /mis à jour/);
    assert.equal(await readFile(copie, 'utf8'), CLI_SERVIE);
    assert.ok(((await stat(copie)).mode & 0o111) !== 0, 'reste exécutable');
    const deux = await lancerCopie();
    assert.match(deux.stdout, /déjà à jour/);
  });

  test('version servie illisible : rien n\'est remplacé', async () => {
    const copie = join(tmp, 'veridian');
    const actuelle = await readFile(CLI, 'utf8');
    await writeFile(copie, actuelle, { mode: 0o755 });
    CLI_SERVIE = '<html>page d\'erreur</html>';
    const r = await new Promise((ok) => execFile(process.execPath, [copie, 'maj'], { env: { ...process.env, HOME: home, VERIDIAN_HUB: '' }, timeout: 20000 }, (err, stdout, stderr) => ok({ code: err ? err.code ?? 1 : 0, stderr })));
    assert.notEqual(r.code, 0);
    assert.equal(await readFile(copie, 'utf8'), actuelle);
  });
});

