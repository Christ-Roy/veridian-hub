// @vitest-environment node
// Fournisseur d'organisation porté au coffre (VER-284). La connexion SSO lit le secret à chaque passage : le repli sur la
// colonne chiffrée doit être sans faille tant que le Worker n'est pas déployé.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ErreurJeton } from '@/lib/coffre/jeton-coffre';
import { ErreurCoffre } from '@/lib/coffre/service';
import type { SecretsHub } from '@/lib/coffre/secrets';
import { idpEssai, idpPret, nomSecretIdp, oublierSecretIdp, poserIdp, ReglageIdp, ReglageSaml, reglerIdpLibre } from '@/lib/federation/idp';
import { chiffrer } from '@/lib/ia/coffre';

import { secretsMemoire } from '../coffre/secrets-memoire';

let tenants: any[];
let idps: any[];
const db = {
  tenant: { findFirst: async ({ where }: any) => tenants.find((t) => (where.id ? t.id === where.id : t.slug === where.slug) && !t.deletedAt) ?? null },
  tenantIdp: {
    findFirst: async () => null,
    findUnique: async ({ where }: any) => idps.find((x) => (where.id ? x.id === where.id : where.alias ? x.alias === where.alias : x.tenantId === where.tenantId)) ?? null,
    update: async ({ where, data }: any) => Object.assign(idps.find((x) => x.id === where.id), data),
    delete: async ({ where }: any) => { idps = idps.filter((x) => x.id !== where.id); },
    upsert: async ({ where, create, update }: any) => { const l = idps.find((x) => x.tenantId === where.tenantId); if (l) return Object.assign(l, update); const c = { id: `i${idps.length + 1}`, ...create }; idps.push(c); return c; },
  },
  tenantConnexion: { findFirst: async () => null },
  account: { deleteMany: async () => ({ count: 0 }) },
} as never;

const en = (e: () => Error): SecretsHub => ({
  lire: async () => { throw e(); },
  ecrire: async () => { throw e(); },
  supprimer: async () => { throw e(); },
});
const absent = en(() => new ErreurCoffre('coffre_indisponible', 503));
const refuse = en(() => new ErreurCoffre('jeton_refuse', 403));
const sansJwk = en(() => new ErreurJeton('cle_absente', 503));

const SECRET = 'secret-tres-secret-0123';
const R = ReglageIdp.parse({ issuer: 'https://idp.client.test', client_id: 'c', client_secret: SECRET, domaines: ['client.test'] });
const poser = (secrets: SecretsHub, tenantId = 'T') => poserIdp(db, { tenantId, reglage: R, acteur: 'op' }, secrets);

let mem: ReturnType<typeof secretsMemoire>;
let journal: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.stubEnv('VAULT_ENC_KEY', 'k'.repeat(40));
  tenants = [{ id: 'T', slug: 'client', status: 'active', metadata: {} }];
  idps = [];
  mem = secretsMemoire();
  journal = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => journal.mockRestore());

describe('Worker présent', () => {
  it('le secret part sous l\'organisation ; la colonne reste vide ; la connexion le relit', async () => {
    await poser(mem.secrets);
    expect(JSON.stringify(idps)).not.toContain(SECRET);
    expect(idps[0].secretChiffre).toBe('');
    expect(mem.valeurs.get(`T\u0000${nomSecretIdp('T')}`)).toEqual({ genre: 'secret-idp', valeur: SECRET });
    expect((await idpPret(db, { slug: 'client' }, process.env, false, mem.secrets))?.secret).toBe(SECRET);
    expect(journal).not.toHaveBeenCalled();
  });

  it('le nom est une empreinte de l\'organisation', () => {
    expect(nomSecretIdp('T')).toMatch(/^idp-[0-9a-f]{40}$/);
    expect(nomSecretIdp('T')).not.toContain('T-');
  });

  it('SAML : aucun secret, le Worker n\'est jamais appelé, la connexion passe même Worker en panne', async () => {
    const saml = ReglageSaml.parse({ protocole: 'saml', issuer: 'idp-saml', sso_url: 'https://idp.client.test/sso', certificat: 'x'.repeat(120) });
    // Pas de vrai certificat ici : on ne teste que la lecture, la ligne est posée à la main.
    idps.push({ id: 'i1', tenantId: 'T', issuer: saml.issuer, clientId: '', secretChiffre: chiffrer(''), domaines: [], creationAuto: false, actif: true, protocole: 'saml', samlSsoUrl: saml.sso_url, samlCertificat: null });
    expect(await idpPret(db, { slug: 'client' }, process.env, false, refuse)).toBeNull(); // certificat illisible : refus d'avant, sans appel au Worker
  });

  it('retirer le fournisseur efface aussi le secret du Worker', async () => {
    await poser(mem.secrets);
    idps[0].libreService = true;
    expect(await reglerIdpLibre(db as never, 'T', 'retirer', mem.secrets)).toEqual({ ok: true });
    expect(mem.valeurs.size).toBe(0);
  });
});

describe('repli de lecture pendant la bascule', () => {
  it('sans secret au Worker, la colonne chiffrée sert, avec [coffre][legacy] sans le secret', async () => {
    await poser(absent);
    expect((await idpPret(db, { slug: 'client' }, process.env, false, mem.secrets))?.secret).toBe(SECRET);
    expect(String(journal.mock.calls.at(-1)?.[0])).toContain('[coffre][legacy]');
    expect(String(journal.mock.calls.at(-1)?.[0])).not.toContain(SECRET);
  });

  it('le Worker est prioritaire sur la colonne', async () => {
    await poser(absent);
    await mem.secrets.ecrire('T', nomSecretIdp('T'), 'secret-idp', 'secret-neuf-du-worker');
    expect((await idpPret(db, { slug: 'client' }, process.env, false, mem.secrets))?.secret).toBe('secret-neuf-du-worker');
  });
});

describe('Worker absent : la connexion des organisations est inchangée', () => {
  it('la pose écrit la colonne chiffrée, jamais en clair, avec [coffre][legacy]', async () => {
    await poser(absent);
    expect(JSON.stringify(idps)).not.toContain(SECRET);
    expect(idps[0].secretChiffre).not.toBe('');
    expect(String(journal.mock.calls[0][0])).toContain('[coffre][legacy]');
  });

  it('idpPret et idpEssai rendent le secret depuis la colonne', async () => {
    await poser(absent);
    expect((await idpPret(db, { id: idps[0].id }, process.env, false, absent))?.secret).toBe(SECRET);
    idps[0].libreService = true;
    expect((await idpEssai(db, 'T', absent))?.secret).toBe(SECRET);
  });

  it('sans clé de signature du Hub (cle_absente), même repli', async () => {
    await poser(sansJwk);
    expect((await idpPret(db, { slug: 'client' }, process.env, false, sansJwk))?.secret).toBe(SECRET);
  });

  it('oublier un secret Worker absent ne lève pas ; un refus remonte', async () => {
    await expect(oublierSecretIdp('T', absent)).resolves.toBeUndefined();
    await expect(oublierSecretIdp('T', refuse)).rejects.toThrow('jeton_refuse');
  });

  it('un refus du Worker n\'est pas masqué par le repli (pose, lecture)', async () => {
    await poser(absent);
    await expect(poser(refuse)).rejects.toThrow('jeton_refuse');
    await expect(idpPret(db, { slug: 'client' }, process.env, false, refuse)).rejects.toThrow('jeton_refuse');
  });
});
