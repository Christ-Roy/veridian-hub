/**
 * Chaque test de hub-oidc est vu échouer : une copie de oidc/ reçoit UN sabotage (remplacement littéral, présent une seule fois,
 * sinon le sabotage lui-même est faux), la suite tourne sur la copie, et le test nommé doit tomber. Sans sabotage, tout passe.
 *
 *   cd oidc && npm run sabotages            (sur le bastion : lourd-si-bastion sh -c 'cd oidc && npm ci && npm run sabotages')
 *
 * Sortie 0 : la suite intacte passe et chaque sabotage est vu ; 1 : un sabotage passe inaperçu (test qui ne mesure rien) ou la
 * suite intacte échoue ; 2 : un sabotage ne s'applique plus (le code a changé : mettre la liste à jour).
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OIDC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS = path.resolve(OIDC, '..', 'prisma', 'migrations');

const SABOTAGES = [
  ['aligner_inerte', 'politique.mjs', "if (oidc.route !== 'authorization' || verdicts.has(ctx)) return;", 'return;', /PREMIER passage/],
  ['login_required_absent', 'politique.mjs', "'login_required',\n        (ctx) =>", "'login_required',\n        (ctx) => false &&", /sans session du Hub : login_required/],
  ['hub_muet_non_signale', 'politique.mjs', "(ctx) => verdict(ctx).etat === 'indisponible'),", '(ctx) => false),', /fermé par défaut/],
  ['adresse_non_prouvee_ignoree', 'politique.mjs', "v.etat === 'connecte' && v.compte.email_verified === true;", "v.etat === 'connecte';", /non prouvée/],
  ['session_survit_au_hub', 'politique.mjs', 'if (!s.accountId) return;', 'return;', /Hub déconnecté|\(2\)/],
  // Invariants du crochet (1) à (3).
  ['fixation_de_session', 'politique.mjs', "s.uid = randomBytes(16).toString('base64url');\n      s.resetIdentifier();", '', /\(1\)/],
  ['session_nee_sans_compte', 'politique.mjs', 'await s.destroy();', 's.resetIdentifier();', /\(2\)/],
  ['crochet_hors_autorisation', 'configuration.mjs', '  provider.use(async (ctx, next) => {\n    const m =',
    "  provider.use(async (ctx, next) => { await hub.session(ctx.get('cookie'), 'x'); return next(); });\n  provider.use(async (ctx, next) => {\n    const m =", /\(2\)/],
  ['compte_hors_verdict', 'politique.mjs', "if (v) return v.etat === 'connecte' && v.compte.hub_user_id === sub ? compteOidc(sub, v.compte) : undefined;", '', /\(3\)/],
  ['compte_du_parametre', 'politique.mjs', 'accountId: compte.hub_user_id,', 'accountId: oidc.params.login_hint || compte.hub_user_id,', /\(3\)/],
  ['hub_muet_ancien_compte', 'politique.mjs',
    ["(ctx) => verdict(ctx).etat === 'indisponible'),", '(ctx) => !prouve(verdict(ctx)) || ctx.oidc.session.accountId !== verdict(ctx).compte.hub_user_id),'],
    ['(ctx) => false),', '(ctx) => !ctx.oidc.session.accountId),'], /\(3\)/],
  ['backchannel_muet', 'politique.mjs', 'await client.backchannelLogout(accountId, sid);', 'void sid;', /back-channel/],
  ['login_ailleurs', 'politique.mjs', '`${hubPublic}/login?callbackUrl=', '`${hubPublic}/connexion?callbackUrl=', /interactif sans session/],
  ['callback_absolue', 'politique.mjs', 'encodeURIComponent(`${retour.pathname}${retour.search}`)', 'encodeURIComponent(retour.href)', /interactif sans session/],
  ['signature_interne_fausse', 'cles.mjs', "update(`${ts}.${corps}`).digest('hex');", "update(`${ts}.${corps}x`).digest('hex');", /PREMIER passage/],
  ['fenetre_elargie', 'cles.mjs', '> FENETRE_MS) return false;', '> FENETRE_MS * 1000) return false;', /signature interne/],
  ['kid_change', 'cles.mjs', 'kid: jwk.kid, alg', "kid: 'autre', alg", /discovery/],
  ['deconnecter_sans_signature', 'serveur.mjs', 'if (!verifier(cleInterne, corps,', 'if (false && !verifier(cleInterne, corps,', /oidc-interne\/deconnecter/],
  ['pkce_facultatif', 'configuration.mjs', 'pkce: { required: () => true }', 'pkce: { required: () => false }', /PKCE obligatoire/],
  ['rotation_coupee', 'configuration.mjs', 'rotateRefreshToken: true,', 'rotateRefreshToken: false,', /PREMIER passage/],
  ['orgs_absentes', 'configuration.mjs', "veridian: ['veridian_orgs'],", 'veridian: [],', /PREMIER passage/],
  ['client_inactif_accepte', 'adaptateur.mjs', 'WHERE client_id = $1 AND actif', 'WHERE client_id = $1', /client inactif/],
  ['expiree_rendue', 'adaptateur.mjs', 'AND (expires_at IS NULL OR expires_at > now()) LIMIT 1', 'LIMIT 1', /adaptateur/],
  ['purge_jamais', 'adaptateur.mjs', 'if (Date.now() - dernierePurge < PURGE_MS) return;', 'return;', /adaptateur/],
];

function lancer(dossier) {
  const fichiers = ['test/cles.test.mjs', 'test/fournisseur.test.mjs'];
  const r = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', ...fichiers], {
    cwd: dossier, encoding: 'utf8', env: { ...process.env, OIDC_MIGRATIONS: MIGRATIONS, OIDC_TEST_JOURNAL: '0' }, timeout: 300_000,
  });
  const tombes = [...(r.stdout ?? '').matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((m) => m[1]);
  return { code: r.status, tombes };
}

const intacte = lancer(OIDC);
if (intacte.code !== 0) {
  console.error(`suite intacte en échec (${intacte.tombes.join(' | ')}) : aucun sabotage ne peut être jugé`);
  process.exit(1);
}
console.log('suite intacte : verte');

let rate = 0;
for (const [nom, fichier, avant, apres, attendu] of SABOTAGES) {
  const copie = mkdtempSync(path.join(tmpdir(), `oidc-sabotage-${nom}-`));
  try {
    cpSync(OIDC, copie, { recursive: true, filter: (src) => !src.includes(`${path.sep}node_modules`) });
    symlinkSync(path.join(OIDC, 'node_modules'), path.join(copie, 'node_modules'));
    const cible = path.join(copie, fichier);
    let texte = readFileSync(cible, 'utf8');
    const avants = [avant].flat();
    const apres_ = [apres].flat();
    avants.forEach((a, i) => {
      if (texte.split(a).length !== 2) {
        console.error(`NON ABOUTI ${nom} : « ${a} » absent ou multiple dans ${fichier}`);
        process.exit(2);
      }
      texte = texte.replace(a, () => apres_[i]);
    });
    writeFileSync(cible, texte);
    const { code, tombes } = lancer(copie);
    const vu = code !== 0 && tombes.some((t) => attendu.test(t));
    if (!vu) rate += 1;
    console.log(`${vu ? 'VU     ' : 'RATÉ   '} ${nom} : ${tombes.length ? tombes.filter((t) => t !== 'hub-oidc' && t !== 'clés de hub-oidc').join(' | ') : 'rien ne tombe'}`);
  } finally {
    rmSync(copie, { recursive: true, force: true });
  }
}
console.log(rate ? `${rate} sabotage(s) passé(s) inaperçu(s)` : `${SABOTAGES.length} sabotages, tous vus`);
process.exit(rate ? 1 : 0);
