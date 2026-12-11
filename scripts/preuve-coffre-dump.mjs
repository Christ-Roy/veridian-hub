#!/usr/bin/env node
// Preuve du coffre (VER-284) : tente de déchiffrer, dans un dump de la base du Hub, tout ce qui ressemble à un scellé,
// avec TOUT ce qui reste sur nos serveurs (VAULT_ENC_KEY_ANCIENNE si on la garde, AUTH_SECRET). Ne déchiffre que pour
// compter : aucune valeur n'est affichée, écrite ni journalisée.
//
// Usage : node scripts/preuve-coffre-dump.mjs <dump.sql>
// Sorties : 0 = 0 secret déchiffrable ; 1 = au moins un déchiffrable ; 2 = non abouti (canari KO, aucune clé, dump illisible).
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
  for (const b of lignesCopy(dump)) {
    if (b.table !== 'oidc_clients' || !authSecret) continue;
    const idx = b.colonnes.indexOf('secret_chiffre');
    if (idx < 0) continue;
    for (const r of b.rows) {
      if (!r[idx] || r[idx] === '\\N') continue;
      trouves.push({ categorie: 'oidc_clients_auth_secret', dechiffrable: ouvreOidc(r[idx], authSecret) });
    }
  }
  const dechiffrables = trouves.filter((x) => x.dechiffrable).length;
  return { etat: dechiffrables === 0 ? 'zero' : 'trouve', epreuves, trouves: resume(trouves), dechiffrables };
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
  console.log(JSON.stringify({ etat: r.etat, dechiffrables: r.dechiffrables, epreuves: r.epreuves.map((e) => ({ cle: e.cle, ok: e.ok })), trouves: r.trouves }));
  process.exit(r.etat === 'zero' ? 0 : 1);
}

if (import.meta.url === `file://${process.argv[1]}`) principal();
