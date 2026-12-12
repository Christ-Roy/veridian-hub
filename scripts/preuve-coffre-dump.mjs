#!/usr/bin/env node
// Preuve du coffre (VER-284) : tente de déchiffrer, dans un dump de la base du Hub, tout ce qui ressemble à un scellé,
// avec TOUT ce qui reste sur nos serveurs (VAULT_ENC_KEY_ANCIENNE si on la garde, AUTH_SECRET). Ne déchiffre que pour
// compter : aucune valeur n'est affichée, écrite ni journalisée.
//
// Usage : node scripts/preuve-coffre-dump.mjs <dump.sql>
// Sorties : 0 = 0 secret déchiffrable ET 0 valeur dans les anciennes colonnes ; 1 = l'un ou l'autre ; 2 = non abouti (canari KO, aucune
// clé, dump illisible). `oidc_clients` reste au Hub (décision du 12/12, docs/COFFRE.md) : compté à part (`horsCoffre`), pas un échec.
//
// Un 0 n'a de sens que si le mécanisme a d'abord déchiffré un canari fabriqué avec la même clé (épreuve de la méthode).

import { readFileSync } from 'node:fs';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

export const GENRES = ['cle-ia', 'jeton-fournisseur', 'cle-api-app', 'autre'];
export const INFO_LEGACY = 'veridian-hub/mon-ia/cles/v1';
const INFO_OIDC = 'veridian-oidc-clients';
const infoGenre = (g) => `veridian-hub/coffre/${g}/v2`;

const cleHkdf = (maitre, info) => Buffer.from(hkdfSync('sha256', Buffer.from(maitre, 'utf8'), Buffer.alloc(0), info, 32));

/** Vrai si le scellé `v1|v2` s'ouvre avec cette clé et ce contexte (l'étiquette GCM est vérifiée). */
export function ouvre(scelle, maitre, info) {
  const p = scelle.split('.');
  if (p.length !== 4) return false;
  try {
    const d = createDecipheriv('aes-256-gcm', cleHkdf(maitre, info), Buffer.from(p[1], 'base64url'));
    d.setAuthTag(Buffer.from(p[2], 'base64url'));
    d.update(Buffer.from(p[3], 'base64url'));
    d.final();
    return true;
  } catch {
    return false;
  }
}

/** Format OIDC (lib/oidc/secrets-clients) : `iv.(chiffré||étiquette 16)`, clé dérivée d'AUTH_SECRET. */
export function ouvreOidc(scelle, authSecret) {
  const p = scelle.split('.');
  if (p.length !== 2) return false;
  try {
    const buf = Buffer.from(p[1], 'base64url');
    const d = createDecipheriv('aes-256-gcm', cleHkdf(authSecret, INFO_OIDC), Buffer.from(p[0], 'base64url'));
    d.setAuthTag(buf.subarray(buf.length - 16));
    d.update(buf.subarray(0, buf.length - 16));
    d.final();
    return true;
  } catch {
    return false;
  }
}

/** Scellé fabriqué comme le Hub le faisait : sert d'épreuve de la méthode. */
export function scelleV1(clair, maitre, info) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', cleHkdf(maitre, info), iv);
  const ct = Buffer.concat([c.update(clair, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

/** Blocs COPY de pg_dump : table, colonnes, lignes (tabulées, `\N` = NULL). */
export function lignesCopy(dump) {
  const blocs = [];
  const lignes = dump.split('\n');
  for (let i = 0; i < lignes.length; i++) {
    const m = /^COPY\s+([\w."]+)\s*\(([^)]*)\)\s+FROM stdin;$/.exec(lignes[i]);
    if (!m) continue;
    const colonnes = m[2].split(',').map((c) => c.trim().replace(/"/g, ''));
    const rows = [];
    for (let j = i + 1; j < lignes.length && lignes[j] !== '\\.'; j++) rows.push(lignes[j].split('\t'));
    blocs.push({ table: m[1].replace(/"/g, '').replace(/^hub_app\./, ''), colonnes, rows });
  }
  return blocs;
}

/**
 * Anciennes colonnes chiffrées (docs/COFFRE.md, décision du 12/12) : une fois la migration faite, elles sont vidées puis supprimées.
 * La preuve exige 0 valeur ni NULL ni vide, même illisible avec nos clés : un reste dit que la migration n'est pas finie.
 * Une colonne absente du dump (supprimée par migration) compte pour 0.
 */
export const COLONNES_LEGACY = {
  ia_branchements: ['cle_scellee'],
  tenant_idp: ['secret_chiffre'],
  connecteur_clients: ['secret_chiffre', 'gestion_chiffre'],
  connexion_externe: ['acces_chiffre', 'refresh_chiffre', 'attente_chiffre'],
  fournisseur_connexions: ['acces_chiffre', 'refresh_chiffre'],
  evenement_abonnement: ['secret_chiffre'],
};

const TOKEN = /\bv[123]\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]{8,})?/g;

export function preuve({ dump, vaultAncienne, authSecret }) {
  // 1. L'épreuve de la méthode : un canari chiffré avec chaque clé doit se déchiffrer.
  const epreuves = [];
  if (vaultAncienne) {
    const canari = scelleV1('canari-de-preuve', vaultAncienne, INFO_LEGACY);
    epreuves.push({ cle: 'VAULT_ENC_KEY_ANCIENNE', ok: ouvre(canari, vaultAncienne, INFO_LEGACY) });
  }
  if (authSecret) {
    const c = (() => {
      const iv = randomBytes(12);
      const k = cleHkdf(authSecret, INFO_OIDC);
      const ci = createCipheriv('aes-256-gcm', k, iv);
      const ct = Buffer.concat([ci.update('canari-oidc', 'utf8'), ci.final()]);
      return `${iv.toString('base64url')}.${Buffer.concat([ct, ci.getAuthTag()]).toString('base64url')}`;
    })();
    epreuves.push({ cle: 'AUTH_SECRET', ok: ouvreOidc(c, authSecret) });
  }
  if (epreuves.length === 0) return { etat: 'non_abouti', raison: 'aucune_cle', epreuves, trouves: [] };
  if (epreuves.some((e) => !e.ok)) return { etat: 'non_abouti', raison: 'canari', epreuves, trouves: [] };

  // 2. Le dump : tokens à préfixe de version, et colonnes OIDC (format sans préfixe).
  const trouves = [];
  const vus = new Set();
  for (const t of dump.match(TOKEN) ?? []) {
    if (vus.has(t)) continue;
    vus.add(t);
    const v = t.split('.')[0];
    if (v === 'v3') {
      trouves.push({ categorie: 'v3_worker', dechiffrable: false });
      continue;
    }
    let ok = false;
    if (vaultAncienne && v === 'v1') ok = ouvre(t, vaultAncienne, INFO_LEGACY);
    if (vaultAncienne && !ok && v === 'v2') ok = GENRES.some((g) => ouvre(t, vaultAncienne, infoGenre(g)));
    trouves.push({ categorie: v === 'v2' ? 'v2_coffre' : v === 'v1' ? 'v1_hub' : 'inconnu', dechiffrable: ok });
  }
  // Hors coffre par décision : comptés à part. Le format OIDC n'a pas de préfixe de version, la recherche par motif ne le voit pas.
  const horsCoffre = {};
  const colonnesNonVides = {};
  // Une MARQUE `coffre:<version>` (lib/coffre/versions.ts) n'est pas une valeur : la colonne NOT NULL n'y garde que la référence
  // du secret, qui vit au Worker. Comptée à part (12/12, après la migration en prod), jamais comme un reste.
  const marques = {};
  const MARQUE = /^coffre:m[0-9]+$/;
  for (const b of lignesCopy(dump)) {
    if (b.table === 'oidc_clients') {
      const idx = b.colonnes.indexOf('secret_chiffre');
      if (idx < 0) continue;
      const n = b.rows.filter((r) => r[idx] && r[idx] !== '\\N').length;
      if (n > 0) horsCoffre.oidc_clients = (horsCoffre.oidc_clients ?? 0) + n;
      continue;
    }
    for (const col of COLONNES_LEGACY[b.table] ?? []) {
      const idx = b.colonnes.indexOf(col);
      if (idx < 0) continue;
      const pleines = b.rows.filter((r) => r[idx] && r[idx] !== '\\N');
      const m = pleines.filter((r) => MARQUE.test(r[idx])).length;
      const n = pleines.length - m;
      if (m > 0) marques[`${b.table}.${col}`] = (marques[`${b.table}.${col}`] ?? 0) + m;
      if (n > 0) colonnesNonVides[`${b.table}.${col}`] = (colonnesNonVides[`${b.table}.${col}`] ?? 0) + n;
    }
  }
  // Un scellé d'oidc_clients reconnu par la recherche de motif (aucun aujourd'hui) ne compte pas non plus : il est hors coffre.
  const dechiffrables = trouves.filter((x) => x.dechiffrable).length;
  const restes = Object.values(colonnesNonVides).reduce((a, n) => a + n, 0);
  return { etat: dechiffrables === 0 && restes === 0 ? 'zero' : 'trouve', epreuves, trouves: resume(trouves), dechiffrables, colonnesNonVides, marques, horsCoffre };
}

function resume(trouves) {
  const par = {};
  for (const t of trouves) {
    const k = `${t.categorie}:${t.dechiffrable ? 'dechiffrable' : 'illisible'}`;
    par[k] = (par[k] ?? 0) + 1;
  }
  return par;
}

function principal() {
  const fichier = process.argv[2];
  if (!fichier) {
    console.error('usage : node scripts/preuve-coffre-dump.mjs <dump.sql>');
    process.exit(2);
  }
  let dump;
  try {
    dump = readFileSync(fichier, 'utf8');
  } catch {
    console.error('dump illisible : non abouti');
    process.exit(2);
  }
  const vaultAncienne = (process.env.VAULT_ENC_KEY_ANCIENNE ?? '').trim() || undefined;
  const authSecret = (process.env.AUTH_SECRET ?? '').trim() || undefined;
  const r = preuve({ dump, vaultAncienne, authSecret });
  if (r.etat === 'non_abouti') {
    console.log(JSON.stringify({ etat: 'non_abouti', raison: r.raison, epreuves: r.epreuves.map((e) => ({ cle: e.cle, ok: e.ok })) }));
    process.exit(2);
  }
  console.log(JSON.stringify({ etat: r.etat, dechiffrables: r.dechiffrables, colonnesNonVides: r.colonnesNonVides, marques: r.marques, horsCoffre: r.horsCoffre, epreuves: r.epreuves.map((e) => ({ cle: e.cle, ok: e.ok })), trouves: r.trouves }));
  process.exit(r.etat === 'zero' ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) principal();
