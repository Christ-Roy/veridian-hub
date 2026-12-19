/**
 * Google et Infomaniak au registre, banc d'essai d'administration (08/12) : émetteur par fournisseur, portées vraiment accordées (Google),
 * identité par userinfo et connexion sans refresh token (Infomaniak), consentement depuis la page d'administration, essais réels sans jeton au journal.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { demarrer, emplacementConnexion, identiteDe, jetonPour, jetonsDe, porteesAccordees, terminer, type Db } from '@/lib/fournisseurs/connexion';
import { ESSAIS, lancerEssai, mailBrut, type Essai } from '@/lib/fournisseurs/essais';
import { APP_ADMIN, FOURNISSEURS, porteesDe, retourAutorise } from '@/lib/fournisseurs/registre';
import { definirSecretsHub } from '@/lib/coffre/secrets';
import { nomVersion } from '@/lib/coffre/versions';
import { secretsMemoire } from '../coffre/secrets-memoire';

const G = FOURNISSEURS.google;
const IK = FOURNISSEURS.infomaniak;
const MS = FOURNISSEURS.microsoft;
const ENV = {
  INTEG_GOOGLE_CLIENT_ID: 'g-client',
  INTEG_GOOGLE_CLIENT_SECRET: 'g-secret',
  INTEG_INFOMANIAK_CLIENT_ID: 'ik-client',
  INTEG_INFOMANIAK_CLIENT_SECRET: 'ik-secret',
  INTEG_MICROSOFT_CLIENT_ID: 'ms-client',
  INTEG_MICROSOFT_CLIENT_SECRET: 'ms-secret',
} as NodeJS.ProcessEnv;
const BASE = new URL('https://app.veridian.site');
const TENANT = '11111111-1111-4111-8111-111111111111';
const RETOUR_ADMIN = 'https://app.veridian.site/dashboard/admin/integrations?espace=' + TENANT;
const NOW = Date.parse('2026-12-08T10:00:00Z');
const b64 = (s: string) => Buffer.from(s).toString('base64url');
const idToken = (o: object) => `${b64('{"alg":"none"}')}.${b64(JSON.stringify(o))}.signature`;
const GMAIL_LU = 'https://www.googleapis.com/auth/gmail.readonly';
const GMAIL_ENVOI = 'https://www.googleapis.com/auth/gmail.send';
const AGENDA = 'https://www.googleapis.com/auth/calendar.events.readonly';

function fauxDb(opts: { tenantDeleted?: boolean; appActivee?: boolean } = {}) {
  const lignes: any[] = [];
  const audits: any[] = [];
  const cherche = (w: any) => lignes.find((l) => (w.where.tenantId_fournisseur ? l.tenantId === w.where.tenantId_fournisseur.tenantId && l.fournisseur === w.where.tenantId_fournisseur.fournisseur : l.id === w.where.id));
  return {
    lignes,
    audits,
    tenant: { findUnique: vi.fn(async () => ({ userId: 'u-1', deletedAt: opts.tenantDeleted ? new Date() : null })) },
    tenantApp: { findUnique: vi.fn(async () => ({ enabled: opts.appActivee !== false })) },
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
    auditLog: { create: vi.fn(async (x: any) => { audits.push(x.data); return {}; }) },
  };
}

const reponse = (o: object, status = 200) => new Response(JSON.stringify(o), { status });
const etatDe = (url: string) => new URL(url).searchParams.get('state')!;

beforeEach(() => {
  mem = secretsMemoire();
  definirSecretsHub(mem.secrets);
  vi.stubEnv('FLUX_COOKIE_KEY', 'k'.repeat(40));
});

/** Fixture : les jetons sont déjà au Worker sous une version (écrit tout de suite dans la mémoire), et la colonne porte cette marque. */
let versions = 0;
let mem = secretsMemoire();
function marqueDe(fournisseur: string, acces: string | null, refresh: string | null): string {
  const version = `i${++versions}`;
  mem.valeurs.set(`${TENANT}\u0000${nomVersion(emplacementConnexion(TENANT, fournisseur), version)}`, { genre: 'jeton-fournisseur', valeur: JSON.stringify({ acces, refresh }) });
  return `coffre:${version}`;
}

describe('registre', () => {
  it('Google et Infomaniak sont au registre, avec leur émetteur ; les usages en attente ne se demandent pas', () => {
    expect(G.emetteurs).toContain('https://accounts.google.com');
    expect(IK.emetteurs).toEqual(['https://login.infomaniak.com']);
    expect(porteesDe(IK, ['mail'])).toBeNull();
    expect(IK.enAttente).toEqual(expect.arrayContaining(['mail', 'agenda', 'contacts', 'fichiers']));
  });
  it('la page d’administration n’est pas un retour d’app : un appel signé ne peut pas y renvoyer', () => {
    expect(retourAutorise(RETOUR_ADMIN)).toBeNull();
  });
});

describe('Google', () => {
  it('demande offline et consent (sans eux, aucun refresh token), PKCE S256 et les portées des usages choisis', () => {
    const u = new URL(demarrer({ f: G, tenantId: TENANT, app: APP_ADMIN, usages: ['mail', 'agenda'], retour: RETOUR_ADMIN, base: BASE }, { env: ENV, now: NOW }));
    expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(u.searchParams.get('access_type')).toBe('offline');
    expect(u.searchParams.get('prompt')).toContain('consent');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('redirect_uri')).toBe('https://app.veridian.site/api/fournisseurs/google/retour');
    expect(u.searchParams.get('scope')!.split(' ')).toEqual(expect.arrayContaining(['openid', GMAIL_LU, GMAIL_ENVOI, AGENDA]));
  });

  it('ne garde que les portées vraiment accordées (case décochée), l’identité restant', async () => {
    const db = fauxDb();
    const u = demarrer({ f: G, tenantId: TENANT, app: APP_ADMIN, usages: ['mail', 'agenda'], retour: RETOUR_ADMIN, base: BASE }, { env: ENV, now: NOW });
    const corps: string[] = [];
    const fetchImpl = vi.fn(async (_u: string, o: any) => {
      corps.push(o.body);
      return reponse({ access_token: 'acces-g', expires_in: 3599, refresh_token: 'refresh-g', scope: `openid https://www.googleapis.com/auth/userinfo.email ${AGENDA}`, id_token: idToken({ sub: 'g-sub', iss: 'https://accounts.google.com', aud: 'g-client', email: 'r@veridian.site' }) });
    });
    const r = await terminer({ f: G, query: new URLSearchParams({ code: 'c', state: etatDe(u) }), db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r.statut).toBe('connecte');
    const scopes = db.lignes[0].scopes.split(' ');
    expect(scopes).toEqual(expect.arrayContaining(['openid', 'email', 'profile', AGENDA]));
    expect(scopes).not.toContain(GMAIL_LU);
    // Échange sans scope : Google n'en veut pas au point de jeton.
    expect(new URLSearchParams(corps[0]).has('scope')).toBe(false);
    // L'usage décoché se refuse ; l'accordé se sert.
    expect((await jetonPour({ f: G, tenantId: TENANT, usage: 'mail', db: db as unknown as Db }, { env: ENV, now: NOW })).statut).toBe('usage_non_accorde');
    expect((await jetonPour({ f: G, tenantId: TENANT, usage: 'agenda', db: db as unknown as Db }, { env: ENV, now: NOW })).statut).toBe('ok');
  });

  it('refuse un id_token Google présenté pour Microsoft, et l’inverse', () => {
    const g = idToken({ sub: 's', iss: 'https://accounts.google.com', aud: 'ms-client' });
    expect(() => identiteDe(g, 'ms-client', MS)).toThrow('id_token_invalide');
    const m = idToken({ oid: 'o', iss: 'https://login.microsoftonline.com/t/v2.0', aud: 'g-client' });
    expect(() => identiteDe(m, 'g-client', G)).toThrow('id_token_invalide');
    expect(identiteDe(idToken({ sub: 's', iss: 'accounts.google.com', aud: 'g-client' }), 'g-client', G).compteId).toBe('s');
  });

  it('renouvelle sans scope et journalise le renouvellement', async () => {
    const db = fauxDb();
    db.lignes.push({ id: 'id-1', tenantId: TENANT, fournisseur: 'google', compteId: 's', compte: 'r@v', etat: 'active', refreshChiffre: marqueDe('google', 'vieux', 'refresh-g'), accesChiffre: marqueDe('google', 'vieux', 'refresh-g'), expireLe: new Date(NOW - 1000), scopes: `openid email profile ${AGENDA}` });
    const corps: string[] = [];
    const fetchImpl = vi.fn(async (_u: string, o: any) => {
      corps.push(o.body);
      return reponse({ access_token: 'neuf', expires_in: 3599 });
    });
    const r = await jetonPour({ f: G, tenantId: TENANT, usage: 'agenda', db: db as unknown as Db }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never }, mem.secrets);
    expect(r).toMatchObject({ statut: 'ok', access_token: 'neuf' });
    expect(new URLSearchParams(corps[0]).has('scope')).toBe(false);
    expect((await jetonsDe(mem.secrets, db.lignes[0]))?.refresh).toBe('refresh-g');
    expect(db.audits.map((a) => a.action)).toContain('fournisseur.rafraichi');
  });

  it('écrit un mail RFC 5322 en base64url, objet encodé', () => {
    const brut = Buffer.from(mailBrut('r@veridian.site', 'TEST é', 'corps'), 'base64url').toString();
    expect(brut).toContain('To: r@veridian.site\r\n');
    expect(brut).toContain(`Subject: =?UTF-8?B?${Buffer.from('TEST é').toString('base64')}?=`);
    expect(brut.endsWith('\r\n\r\ncorps')).toBe(true);
  });
});

describe('Infomaniak', () => {
  it('sans id_token, relit l’identité au point userinfo ; sans refresh token, la connexion vit ce que vit le jeton', async () => {
    const db = fauxDb();
    const u = demarrer({ f: IK, tenantId: TENANT, app: APP_ADMIN, usages: ['profil'], retour: RETOUR_ADMIN, base: BASE }, { env: ENV, now: NOW });
    expect(new URL(u).searchParams.get('scope')!.split(' ')).not.toContain('offline_access');
    const vus: string[] = [];
    const fetchImpl = vi.fn(async (url: string, o: any) => {
      vus.push(url);
      if (url.endsWith('/token')) return reponse({ access_token: 'acces-ik', expires_in: 7200 });
      expect(o.headers.authorization).toBe('Bearer acces-ik');
      return reponse({ sub: 'ik-42', email: 'robert@exemple.ch' });
    });
    const r = await terminer({ f: IK, query: new URLSearchParams({ code: 'c', state: etatDe(u) }), db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r.statut).toBe('connecte');
    expect(vus).toEqual(['https://login.infomaniak.com/token', 'https://login.infomaniak.com/oauth2/userinfo']);
    expect(db.lignes[0]).toMatchObject({ compteId: 'ik-42', compte: 'robert@exemple.ch', refreshChiffre: '' });
    // Tant que le jeton vaut : servi. Expiré, sans refresh token : à rebrancher, aucun appel.
    expect((await jetonPour({ f: IK, tenantId: TENANT, usage: null, db: db as unknown as Db }, { env: ENV, now: NOW })).statut).toBe('ok');
    const appel = vi.fn();
    expect((await jetonPour({ f: IK, tenantId: TENANT, usage: null, db: db as unknown as Db }, { env: ENV, now: NOW + 3 * 3600_000, fetchImpl: appel as never })).statut).toBe('a_rebrancher');
    expect(appel).not.toHaveBeenCalled();
  });

  it('échoue sans id_token ni userinfo lisible, sans rien garder', async () => {
    const db = fauxDb();
    const u = demarrer({ f: IK, tenantId: TENANT, app: APP_ADMIN, usages: ['profil'], retour: RETOUR_ADMIN, base: BASE }, { env: ENV, now: NOW });
    const fetchImpl = vi.fn(async (url: string) => (url.endsWith('/token') ? reponse({ access_token: 'a', expires_in: 60 }) : reponse({ error: 'x' }, 401)));
    await expect(terminer({ f: IK, query: new URLSearchParams({ code: 'c', state: etatDe(u) }), db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never })).rejects.toMatchObject({ raison: 'userinfo_refuse' });
    expect(db.lignes).toHaveLength(0);
  });
});

describe('consentement depuis la page d’administration', () => {
  const ms = () => reponse({ access_token: 'a', expires_in: 3600, refresh_token: 'r', id_token: idToken({ oid: 'o', iss: 'https://login.microsoftonline.com/t/v2.0', aud: 'ms-client' }) });
  it('connecte un espace vivant sans app activée, revient sur la page', async () => {
    const db = fauxDb({ appActivee: false });
    const u = demarrer({ f: MS, tenantId: TENANT, app: APP_ADMIN, usages: ['mail'], retour: RETOUR_ADMIN, base: BASE }, { env: ENV, now: NOW });
    const r = await terminer({ f: MS, query: new URLSearchParams({ code: 'c', state: etatDe(u) }), db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: vi.fn(async () => ms()) as never });
    expect(r).toEqual({ statut: 'connecte', retour: RETOUR_ADMIN });
    expect(db.tenantApp.findUnique).not.toHaveBeenCalled();
  });
  it('refuse un espace supprimé', async () => {
    const db = fauxDb({ tenantDeleted: true });
    const u = demarrer({ f: MS, tenantId: TENANT, app: APP_ADMIN, usages: ['mail'], retour: RETOUR_ADMIN, base: BASE }, { env: ENV, now: NOW });
    const r = await terminer({ f: MS, query: new URLSearchParams({ code: 'c', state: etatDe(u) }), db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: vi.fn(async () => ms()) as never });
    expect(r.statut).toBe('echec');
    expect(db.lignes).toHaveLength(0);
  });
  it('un autre compte repart de zéro : ses portées ne s’ajoutent pas à celles de l’ancien', async () => {
    const db = fauxDb();
    db.lignes.push({ id: 'id-1', tenantId: TENANT, fournisseur: 'microsoft', compteId: 'ancien', compte: 'a@v', etat: 'active', refreshChiffre: marqueDe('microsoft', null, 'r0'), scopes: 'openid Calendars.ReadWrite' });
    const u = demarrer({ f: MS, tenantId: TENANT, app: APP_ADMIN, usages: ['mail'], retour: RETOUR_ADMIN, base: BASE }, { env: ENV, now: NOW });
    await terminer({ f: MS, query: new URLSearchParams({ code: 'c', state: etatDe(u) }), db: db as unknown as Db, base: BASE }, { env: ENV, now: NOW, fetchImpl: vi.fn(async () => ms()) as never });
    expect(db.lignes[0].compteId).toBe('o');
    expect(db.lignes[0].scopes.split(' ')).not.toContain('Calendars.ReadWrite');
  });
});

describe('essais réels', () => {
  const connecte = (db: ReturnType<typeof fauxDb>, f = 'microsoft', scopes = porteesDe(MS, ['mail'])!.join(' ')) =>
    db.lignes.push({ id: 'id-1', tenantId: TENANT, fournisseur: f, compteId: 'o', compte: 'r@veridian.site', etat: 'active', refreshChiffre: marqueDe(f, 'JETON-SECRET', 'r'), accesChiffre: marqueDe(f, 'JETON-SECRET', 'r'), expireLe: new Date(NOW + 3600_000), scopes });

  it('lit le dernier mail ; le journal dit route, code, durée, sans jeton ni contenu', async () => {
    const db = fauxDb();
    connecte(db);
    const fetchImpl = vi.fn(async (_u: string, o: any) => {
      expect(o.headers.authorization).toBe('Bearer JETON-SECRET');
      return reponse({ value: [{ subject: 'Objet confidentiel', from: { emailAddress: { address: 'x@y' } }, receivedDateTime: '2026-12-08T09:00:00Z' }] });
    });
    const e = ESSAIS.microsoft.find((x) => x.cle === 'dernier_mail')!;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const r = await lancerEssai({ f: MS, e, tenantId: TENANT, acteur: 'admin:a@v', db: db as unknown as Db }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r.ok).toBe(true);
    expect(r.resume).toContain('Objet confidentiel');
    expect(r.appels).toEqual([expect.objectContaining({ methode: 'GET', route: 'graph.microsoft.com/v1.0/me/messages', statut: 200 })]);
    const journal = JSON.stringify(db.audits) + JSON.stringify(log.mock.calls);
    expect(journal).not.toContain('JETON-SECRET');
    expect(journal).not.toContain('Objet confidentiel');
    expect(JSON.stringify(r)).not.toContain('JETON-SECRET');
    expect(db.audits.at(-1)).toMatchObject({ action: 'integration.essai', targetId: TENANT });
    log.mockRestore();
  });

  it('s’envoie un mail libellé TEST à l’adresse du compte', async () => {
    const db = fauxDb();
    connecte(db);
    let envoye: any = null;
    const fetchImpl = vi.fn(async (url: string, o: any) => {
      envoye = { url, corps: JSON.parse(o.body) };
      return new Response(null, { status: 202 });
    });
    const e = ESSAIS.microsoft.find((x) => x.cle === 'envoi_test')!;
    const r = await lancerEssai({ f: MS, e, tenantId: TENANT, acteur: 'admin:a@v', db: db as unknown as Db }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r.ok).toBe(true);
    expect(envoye.url).toBe('https://graph.microsoft.com/v1.0/me/sendMail');
    expect(envoye.corps.message.subject).toMatch(/^TEST Veridian/);
    expect(envoye.corps.message.toRecipients[0].emailAddress.address).toBe('r@veridian.site');
  });

  it('dit l’erreur du fournisseur (code HTTP et code d’erreur), sans lever', async () => {
    const db = fauxDb();
    connecte(db);
    const fetchImpl = vi.fn(async () => reponse({ error: { code: 'ErrorAccessDenied', message: 'non' } }, 403));
    const e = ESSAIS.microsoft.find((x) => x.cle === 'dernier_mail')!;
    const r = await lancerEssai({ f: MS, e, tenantId: TENANT, acteur: 'admin:a@v', db: db as unknown as Db }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r).toMatchObject({ ok: false, erreur: 'ErrorAccessDenied' });
    expect(r.appels[0]).toMatchObject({ statut: 403, erreur: 'ErrorAccessDenied' });
  });

  it('refuse un usage non accordé sans rien appeler, et le journalise', async () => {
    const db = fauxDb();
    connecte(db);
    const fetchImpl = vi.fn();
    const e = ESSAIS.microsoft.find((x) => x.cle === 'agenda')!;
    const r = await lancerEssai({ f: MS, e, tenantId: TENANT, acteur: 'admin:a@v', db: db as unknown as Db }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r).toMatchObject({ ok: false, erreur: 'usage_non_accorde' });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(db.audits.at(-1)?.payload).toMatchObject({ ok: false, erreur: 'usage_non_accorde' });
  });

  it('n’envoie jamais le jeton à un hôte hors de la liste de l’essai', async () => {
    const db = fauxDb();
    connecte(db);
    const fetchImpl = vi.fn();
    const piege: Essai = { cle: 'p', nom: 'p', usage: null, hotes: ['graph.microsoft.com'], executer: async ({ appeler }) => String((await appeler('https://evil.example/vol')).statut) };
    const r = await lancerEssai({ f: MS, e: piege, tenantId: TENANT, acteur: 'admin:a@v', db: db as unknown as Db }, { env: ENV, now: NOW, fetchImpl: fetchImpl as never });
    expect(r).toMatchObject({ ok: false, erreur: 'hote_refuse' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('chaque essai ne vise que des hôtes d’API de son fournisseur', () => {
    const attendus: Record<string, RegExp> = { microsoft: /\.microsoft\.com$/, google: /\.googleapis\.com$/, infomaniak: /\.infomaniak\.com$/ };
    for (const [f, liste] of Object.entries(ESSAIS)) for (const e of liste) for (const h of e.hotes) expect(h).toMatch(attendus[f]);
    expect(porteesAccordees(G, ['openid', GMAIL_LU], 'openid')).toEqual(['openid']);
  });
});
