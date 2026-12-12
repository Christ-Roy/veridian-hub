// @vitest-environment node
import { createHash, createHmac } from 'node:crypto';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/admin/audit-log', () => ({ writeAuditLog: vi.fn(async () => {}) }));

import { appAutorisee, clientDe, demarrer, emplacementConnexion, ErreurFournisseur, jetonPour, jetonsDe, ouvrirEtat, terminer, type Db } from '@/lib/fournisseurs/connexion';
import { verifierAppelSigne } from '@/lib/fournisseurs/appel-signe';
import { FOURNISSEURS, porteesDe, retourAutorise, usagesPermis } from '@/lib/fournisseurs/registre';
import { definirSecretsHub } from '@/lib/coffre/secrets';
import { nomVersion } from '@/lib/coffre/versions';
import { secretsMemoire } from '../coffre/secrets-memoire';

const MS = FOURNISSEURS.microsoft;
const PM = porteesDe(MS, ['mail'])!;
const ENV = { INTEG_MICROSOFT_CLIENT_ID: 'app-client-id', INTEG_MICROSOFT_CLIENT_SECRET: 'secret-clair' } as NodeJS.ProcessEnv;
const BASE = new URL('https://hub.staging.veridian.site');
const TENANT = '11111111-1111-4111-8111-111111111111';
const RETOUR = 'https://crm.app.veridian.site/integrations';
const NOW = Date.parse('2026-12-05T10:00:00Z');
const b64 = (s: string) => Buffer.from(s).toString('base64url');
const idToken = (o: object) => `${b64('{"alg":"none"}')}.${b64(JSON.stringify(o))}.signature`;

/** Base en mémoire : les seules méthodes que le module appelle. */
function fauxDb(opts: { tenantDeleted?: boolean; appActivee?: boolean } = {}) {
  const lignes: any[] = [];
  const cherche = (w: any) => lignes.find((l) => (w.where.tenantId_fournisseur ? l.tenantId === w.where.tenantId_fournisseur.tenantId && l.fournisseur === w.where.tenantId_fournisseur.fournisseur : l.id === w.where.id));
  const db = {
    lignes,
    tenant: { findUnique: vi.fn(async () => ({ userId: 'u-1', deletedAt: opts.tenantDeleted ? new Date() : null })) },
    tenantApp: { findUnique: vi.fn(async () => (opts.appActivee === false ? { enabled: false } : { enabled: true })) },
    fournisseurConnexion: {
      findUnique: vi.fn(async (w: any) => { const x = cherche(w); return x ? { ...x } : null; }),
      upsert: vi.fn(async (w: any) => {
        const ex = cherche(w);
        if (ex) return Object.assign(ex, w.update);
        const neuve = { id: `id-${lignes.length + 1}`, ...w.create };
        lignes.push(neuve);
        return neuve;
      }),
      updateMany: vi.fn(async (w: any) => {
        const cibles = lignes.filter((l) => l.id === w.where.id && (w.where.refreshChiffre === undefined || l.refreshChiffre === w.where.refreshChiffre));
        cibles.forEach((l) => Object.assign(l, w.data));
        return { count: cibles.length };
      }),
    },
    auditLog: { create: vi.fn(async () => ({})) },
  };
  return db;
}

const jetonOk = (extra: object = {}) => new Response(JSON.stringify({ access_token: 'acces-neuf', expires_in: 3600, refresh_token: 'refresh-neuf', id_token: idToken({ oid: 'oid-1', iss: 'https://login.microsoftonline.com/tid-1/v2.0', aud: 'app-client-id', email: 'compte@exemple.test' }), ...extra }), { status: 200 });

beforeEach(() => {
  mem = secretsMemoire();
  definirSecretsHub(mem.secrets);
  vi.stubEnv('FLUX_COOKIE_KEY', 'k'.repeat(40));
});

/** Fixture : les jetons sont déjà au Worker sous une version (écrit tout de suite dans la mémoire), et la colonne porte cette marque. */
let versions = 0;
let mem = secretsMemoire();
function marqueDe(fournisseur: string, acces: string | null, refresh: string | null): string {
  const version = `f${++versions}`;
  mem.valeurs.set(`${TENANT}\u0000${nomVersion(emplacementConnexion(TENANT, fournisseur), version)}`, { genre: 'jeton-fournisseur', valeur: JSON.stringify({ acces, refresh }) });
  return `coffre:${version}`;
}

describe('appel signé app vers Hub', () => {
  const corps = '{"tenantId":"x"}';
  const signer = (app: string, ts: number, secret: string, c = corps) => {
    const h = new Headers({ 'x-veridian-app': app, 'x-veridian-timestamp': String(ts), 'x-veridian-hub-signature': createHmac('sha256', secret).update(`${ts}.${c}`).digest('hex') });
    return h;
  };
  const env = { CRM_HUB_API_SECRET: 'sec-crm' } as NodeJS.ProcessEnv;

  it('accepte une signature juste et rend la clé d’interrupteur de l’app', () => {
    const r = verifierAppelSigne(signer('twenty', NOW, 'sec-crm'), corps, env, NOW);
    expect(r).toEqual({ ok: true, app: 'twenty', appKey: 'twenty' });
  });
  it('refuse une signature fausse, une dérive, une app inconnue, un secret absent', () => {
    expect(verifierAppelSigne(signer('twenty', NOW, 'autre'), corps, env, NOW)).toMatchObject({ ok: false, statut: 401 });
    expect(verifierAppelSigne(signer('twenty', NOW - 600_000, 'sec-crm'), corps, env, NOW)).toMatchObject({ ok: false, statut: 401, raison: 'derive' });
    expect(verifierAppelSigne(signer('inconnue', NOW, 'sec-crm'), corps, env, NOW)).toMatchObject({ ok: false, statut: 400 });
    expect(verifierAppelSigne(signer('twenty', NOW, 'sec-crm'), corps, {} as NodeJS.ProcessEnv, NOW)).toMatchObject({ ok: false, statut: 503 });
  });
  it('refuse un corps modifié après signature', () => {
    expect(verifierAppelSigne(signer('twenty', NOW, 'sec-crm'), '{"tenantId":"y"}', env, NOW)).toMatchObject({ ok: false, statut: 401 });
  });
});

describe('registre', () => {
  it('ne rend un retour qu’à un hôte d’app, en HTTPS, sans identifiant', () => {
    expect(retourAutorise(RETOUR)).toBe(RETOUR);
    expect(retourAutorise('http://crm.app.veridian.site/x')).toBeNull();
    expect(retourAutorise('https://evil.example/x')).toBeNull();
    expect(retourAutorise('https://u:p@crm.app.veridian.site/x')).toBeNull();
    expect(retourAutorise(42)).toBeNull();
  });
  it('lit le client dans l’environnement, jamais en dur', () => {
    expect(clientDe(MS, ENV)).toEqual({ id: 'app-client-id', secret: 'secret-clair' });
    expect(clientDe(MS, {} as NodeJS.ProcessEnv)).toBeNull();
  });
});

describe('consentement', () => {
  it('ouvre l’autorisation Microsoft avec PKCE S256, les portées du registre et un état scellé', () => {
    const url = new URL(demarrer({ f: MS, tenantId: TENANT, app: 'twenty', usages: ['mail'], retour: RETOUR, base: BASE }, { env: ENV, now: NOW }));
    expect(url.origin + url.pathname).toBe('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    expect(url.searchParams.get('redirect_uri')).toBe('https://hub.staging.veridian.site/api/fournisseurs/microsoft/retour');
    expect(url.searchParams.get('scope')).toBe(PM.join(' '));
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    const e = ouvrirEtat(url.searchParams.get('state'), NOW)!;
    expect(e).toMatchObject({ f: 'microsoft', tenantId: TENANT, app: 'twenty', usages: ['mail'], retour: RETOUR });
    expect(url.searchParams.get('code_challenge')).toBe(createHash('sha256').update(e.verifier).digest('base64url'));
  });
  it('refuse sans client configuré, et un état expiré ou altéré', () => {
    expect(() => demarrer({ f: MS, tenantId: TENANT, app: 'twenty', usages: ['mail'], retour: RETOUR, base: BASE }, { env: {} as NodeJS.ProcessEnv })).toThrow(ErreurFournisseur);
    const u = new URL(demarrer({ f: MS, tenantId: TENANT, app: 'twenty', usages: ['mail'], retour: RETOUR, base: BASE }, { env: ENV, now: NOW }));
    expect(ouvrirEtat(u.searchParams.get('state'), NOW + 11 * 60_000)).toBeNull();
    // Altérer le milieu du jeton : le tag d'authentification doit échouer (une retouche en fin de chaîne ne change pas le contenu décodé).
    const s = u.searchParams.get('state')!;
    const m = Math.floor(s.length / 2);
    const altere = s.slice(0, m) + (s[m] === 'A' ? 'B' : 'A') + s.slice(m + 1);
    expect(ouvrirEtat(altere, NOW)).toBeNull();
  });

  it('échange le code, range le refresh token chiffré pour l’espace, et renvoie à l’app', async () => {
    const db = fauxDb();
    const u = new URL(demarrer({ f: MS, tenantId: TENANT, app: 'twenty', usages: ['mail'], retour: RETOUR, base: BASE }, { env: ENV, now: NOW }));
    const appele: { body: string }[] = [];
    const fetchImpl = vi.fn(async (_url: string, o: any) => {
      appele.push({ body: o.body });
      return jetonOk();
    });
    const query = new URLSearchParams({ code: 'code-1', state: u.searchParams.get('state')! });
    const r = await terminer({ f: MS, query, db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r).toEqual({ statut: 'connecte', retour: RETOUR });
    const params = new URLSearchParams(appele[0].body);
    expect(params.get('grant_type')).toBe('authorization_code');
    expect(params.get('client_secret')).toBe('secret-clair');
    const ligne = db.lignes[0];
    expect(ligne).toMatchObject({ tenantId: TENANT, fournisseur: 'microsoft', compteId: 'oid-1', compte: 'compte@exemple.test', etat: 'active' });
    expect(ligne.refreshChiffre).not.toContain('refresh-neuf');
    expect((await jetonsDe(mem.secrets, ligne))?.refresh).toBe('refresh-neuf');
  });

  it('renvoie refus quand la personne a refusé, sans rien garder', async () => {
    const db = fauxDb();
    const u = new URL(demarrer({ f: MS, tenantId: TENANT, app: 'twenty', usages: ['mail'], retour: RETOUR, base: BASE }, { env: ENV, now: NOW }));
    const fetchImpl = vi.fn();
    const r = await terminer({ f: MS, query: new URLSearchParams({ error: 'access_denied', state: u.searchParams.get('state')! }), db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r.statut).toBe('refus');
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(db.lignes).toHaveLength(0);
  });

  it('refuse un id_token d’un autre émetteur ou d’une autre audience', async () => {
    const db = fauxDb();
    const u = new URL(demarrer({ f: MS, tenantId: TENANT, app: 'twenty', usages: ['mail'], retour: RETOUR, base: BASE }, { env: ENV, now: NOW }));
    const mauvais = vi.fn(async () => jetonOk({ id_token: idToken({ oid: 'o', iss: 'https://evil.example/', aud: 'app-client-id' }) }));
    await expect(terminer({ f: MS, query: new URLSearchParams({ code: 'c', state: u.searchParams.get('state')! }), db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: mauvais as never })).rejects.toMatchObject({ raison: 'id_token_invalide' });
    expect(db.lignes).toHaveLength(0);
  });

  it('accepte un compte Microsoft personnel : id_token sans oid (émetteur consumers), identité lue dans sub', async () => {
    // 05/12 : premier consentement réel (compte personnel) rejeté en id_token_invalide, le Hub exigeait oid.
    const db = fauxDb();
    const u = new URL(demarrer({ f: MS, tenantId: TENANT, app: 'twenty', usages: ['mail'], retour: RETOUR, base: BASE }, { env: ENV, now: NOW }));
    const perso = vi.fn(async () => jetonOk({ id_token: idToken({ sub: 'sub-perso', iss: 'https://login.microsoftonline.com/9188040d-6c67-4c5b-b112-36a304b66dad/v2.0', aud: 'app-client-id', email: 'perso@outlook.test' }) }));
    const r = await terminer({ f: MS, query: new URLSearchParams({ code: 'c', state: u.searchParams.get('state')! }), db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: perso as never });
    expect(r.statut).toBe('connecte');
    expect(db.lignes).toHaveLength(1);
  });

  it('demande le scope profile (sans lui, Microsoft n’émet ni oid ni preferred_username)', () => {
    const u = new URL(demarrer({ f: MS, tenantId: TENANT, app: 'twenty', usages: ['mail'], retour: RETOUR, base: BASE }, { env: ENV, now: NOW }));
    expect(u.searchParams.get('scope')!.split(' ')).toContain('profile');
  });

  it('refuse un état inconnu ou altéré', async () => {
    await expect(terminer({ f: MS, query: new URLSearchParams({ code: 'c', state: 'n-importe-quoi' }), db: fauxDb() as unknown as Db, base: BASE }, { env: ENV, now: NOW })).rejects.toMatchObject({ raison: 'etat_invalide' });
  });
});

describe('jeton d’accès frais', () => {
  const avec = (ligne: object) => {
    const db = fauxDb();
    db.lignes.push({ id: 'L1', tenantId: TENANT, fournisseur: 'microsoft', compteId: 'oid-1', compte: 'c@x.test', etat: 'active', refreshChiffre: marqueDe('microsoft', null, 'refresh-1'), accesChiffre: null, expireLe: null, scopes: PM.join(' '), ...ligne });
    return db;
  };

  it('rend le jeton en cache sans rien appeler tant qu’il vaut plus de deux minutes', async () => {
    const X = marqueDe('microsoft', 'acces-cache', 'refresh-1');
    const db = avec({ accesChiffre: X, refreshChiffre: X, expireLe: new Date(NOW + 30 * 60_000) });
    const fetchImpl = vi.fn();
    const r = await jetonPour({ f: MS, tenantId: TENANT, usage: 'mail', db: db as never }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r).toMatchObject({ statut: 'ok', access_token: 'acces-cache' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('renouvelle et fait tourner le refresh token', async () => {
    const X = marqueDe('microsoft', 'vieux', 'refresh-1');
    const db = avec({ accesChiffre: X, refreshChiffre: X, expireLe: new Date(NOW - 1000) });
    const fetchImpl = vi.fn(async () => jetonOk());
    const r = await jetonPour({ f: MS, tenantId: TENANT, usage: 'mail', db: db as never }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never }, mem.secrets);
    expect(r).toMatchObject({ statut: 'ok', access_token: 'acces-neuf' });
    expect(await jetonsDe(mem.secrets, db.lignes[0])).toEqual({ acces: 'acces-neuf', refresh: 'refresh-neuf' });
  });

  it('marque à rebrancher quand le fournisseur refuse le renouvellement (invalid_grant)', async () => {
    const db = avec({ expireLe: null });
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }));
    const r = await jetonPour({ f: MS, tenantId: TENANT, usage: 'mail', db: db as never }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r).toEqual({ statut: 'a_rebrancher' });
    expect(db.lignes[0].etat).toBe('a_rebrancher');
  });

  it('dit « indisponible » sur une panne du fournisseur, sans marquer la connexion', async () => {
    const db = avec({ expireLe: null });
    const fetchImpl = vi.fn(async () => new Response('', { status: 503 }));
    const r = await jetonPour({ f: MS, tenantId: TENANT, usage: 'mail', db: db as never }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r).toEqual({ statut: 'indisponible' });
    expect(db.lignes[0].etat).toBe('active');
  });

  it('dit « absent » sans connexion pour l’espace', async () => {
    expect(await jetonPour({ f: MS, tenantId: TENANT, usage: 'mail', db: fauxDb() as never }, { env: ENV, now: NOW })).toEqual({ statut: 'absent' });
  });
});

describe('app autorisée pour l’espace', () => {
  it('oui si l’app est activée et l’espace vivant, non sinon', async () => {
    expect(await appAutorisee(fauxDb() as never, TENANT, 'twenty')).toBe(true);
    expect(await appAutorisee(fauxDb({ appActivee: false }) as never, TENANT, 'twenty')).toBe(false);
    expect(await appAutorisee(fauxDb({ tenantDeleted: true }) as never, TENANT, 'twenty')).toBe(false);
  });
});

describe('usages et consentement incrémental', () => {
  it('les portées se demandent par usage : mail sans agenda, agenda en plus', () => {
    expect(porteesDe(MS, ['mail'])).not.toContain('Calendars.ReadWrite');
    expect(porteesDe(MS, ['agenda'])).toContain('Calendars.ReadWrite');
    expect(porteesDe(MS, ['agenda'])).toContain('offline_access');
    expect(porteesDe(MS, ['inconnu'])).toBeNull();
    expect(porteesDe(MS, [])).toBeNull();
  });
  it('une app ne demande que les usages qui lui sont permis', () => {
    expect(usagesPermis('twenty', ['mail', 'agenda', 'contacts'])).toBe(true);
    expect(usagesPermis('notifuse', ['agenda'])).toBe(false);
    expect(usagesPermis('inconnue', ['mail'])).toBe(false);
  });
  it('le consentement agenda s’ajoute au mail sans le faire perdre', async () => {
    const db = fauxDb();
    db.lignes.push({ id: 'L1', tenantId: TENANT, fournisseur: 'microsoft', compteId: 'oid-1', compte: 'c@x.test', etat: 'active', refreshChiffre: marqueDe('microsoft', null, 'r'), accesChiffre: null, expireLe: null, scopes: PM.join(' ') });
    const u = new URL(demarrer({ f: MS, tenantId: TENANT, app: 'twenty', usages: ['agenda'], retour: RETOUR, base: BASE }, { env: ENV, now: NOW }));
    expect(u.searchParams.get('scope')).toContain('Calendars.ReadWrite');
    const fetchImpl = vi.fn(async () => jetonOk());
    await terminer({ f: MS, query: new URLSearchParams({ code: 'c', state: u.searchParams.get('state')! }), db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    const scopes = db.lignes[0].scopes.split(' ');
    expect(scopes).toEqual(expect.arrayContaining([...PM, 'Calendars.ReadWrite']));
  });
  it('refuse un usage non accordé à l’espace, puis le sert une fois accordé', async () => {
    const db = fauxDb();
    db.lignes.push({ id: 'L1', tenantId: TENANT, fournisseur: 'microsoft', compteId: 'oid-1', compte: 'c@x.test', etat: 'active', refreshChiffre: marqueDe('microsoft', 'acces', 'r'), accesChiffre: marqueDe('microsoft', 'acces', 'r'), expireLe: new Date(NOW + 3_600_000), scopes: PM.join(' ') });
    expect(await jetonPour({ f: MS, tenantId: TENANT, usage: 'agenda', db: db as never }, { env: ENV, now: NOW })).toEqual({ statut: 'usage_non_accorde' });
    db.lignes[0].scopes = [...PM, ...porteesDe(MS, ['agenda'])!].join(' ');
    expect(await jetonPour({ f: MS, tenantId: TENANT, usage: 'agenda', db: db as never }, { env: ENV, now: NOW })).toMatchObject({ statut: 'ok' });
  });
});
