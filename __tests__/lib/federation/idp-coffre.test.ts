// @vitest-environment node
// Fournisseur d'organisation au coffre (VER-284), sans repli (12/12) : le secret OIDC vit au Worker, sous l'organisation, et nulle part ailleurs.
// Un Worker absent ou refusant lève : la pose ne s'écrit pas, la connexion ne rend aucun secret de remplacement.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ErreurJeton } from '@/lib/coffre/jeton-coffre';
import { ErreurCoffre } from '@/lib/coffre/service';
import type { SecretsHub } from '@/lib/coffre/secrets';
import { idpEssai, idpPret, nomSecretIdp, oublierSecretIdp, poserIdp, ReglageIdp, ReglageSaml, reglerIdpLibre } from '@/lib/federation/idp';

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
  tenants = [{ id: 'T', slug: 'client', status: 'active', metadata: {} }];
  idps = [];
  mem = secretsMemoire();
  journal = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => journal.mockRestore());

describe('Worker présent', () => {
  it('le secret part sous l\'organisation ; aucune colonne de secret ; la connexion le relit', async () => {
    await poser(mem.secrets);
    expect(JSON.stringify(idps)).not.toContain(SECRET);
    expect(idps[0]).not.toHaveProperty('secretChiffre');
    expect(mem.valeurs.get(`T\u0000${nomSecretIdp('T')}`)).toEqual({ genre: 'secret-idp', valeur: SECRET });
    expect((await idpPret(db, { slug: 'client' }, false, mem.secrets))?.secret).toBe(SECRET);
    expect(journal).not.toHaveBeenCalled();
  });

  it('le nom est une empreinte de l\'organisation', () => {
    expect(nomSecretIdp('T')).toMatch(/^idp-[0-9a-f]{40}$/);
    expect(nomSecretIdp('T')).not.toContain('T-');
  });

  it('SAML : aucun secret, le Worker n\'est jamais appelé, la connexion passe même Worker en panne', async () => {
    const saml = ReglageSaml.parse({ protocole: 'saml', issuer: 'idp-saml', sso_url: 'https://idp.client.test/sso', certificat: 'x'.repeat(120) });
    // Pas de vrai certificat ici : on ne teste que la lecture, la ligne est posée à la main.
    idps.push({ id: 'i1', tenantId: 'T', issuer: saml.issuer, clientId: '', domaines: [], creationAuto: false, actif: true, protocole: 'saml', samlSsoUrl: saml.sso_url, samlCertificat: null });
    expect(await idpPret(db, { slug: 'client' }, false, refuse)).toBeNull(); // certificat illisible : refus d'avant, sans appel au Worker
  });

  it('retirer le fournisseur efface aussi le secret du Worker', async () => {
    await poser(mem.secrets);
    idps[0].libreService = true;
    expect(await reglerIdpLibre(db as never, 'T', 'retirer', mem.secrets)).toEqual({ ok: true });
    expect(mem.valeurs.size).toBe(0);
  });
});

describe('Worker absent ou refusant : rien n\'est posé ni rendu ailleurs', () => {
  it('la pose lève coffre_indisponible et n\'écrit aucune ligne', async () => {
    await expect(poser(absent)).rejects.toThrow('coffre_indisponible');
    expect(idps).toHaveLength(0);
  });

  it('une organisation sans secret au Worker ne rend aucun fournisseur : pas de colonne à lire', async () => {
    await poser(mem.secrets);
    mem.valeurs.clear();
    expect(await idpPret(db, { slug: 'client' }, false, mem.secrets)).toBeNull();
  });

  it('idpPret et idpEssai lèvent coffre_indisponible, sans repli', async () => {
    await poser(mem.secrets);
    await expect(idpPret(db, { id: idps[0].id }, false, absent)).rejects.toThrow('coffre_indisponible');
    idps[0].libreService = true;
    await expect(idpEssai(db, 'T', absent)).rejects.toThrow('coffre_indisponible');
  });

  it('sans clé de signature du Hub (cle_absente) : même refus', async () => {
    await expect(poser(sansJwk)).rejects.toThrow('cle_absente');
    expect(idps).toHaveLength(0);
  });

  it('oublier le secret : Worker absent lève (la ligne reste, le retrait se refait) ; un refus remonte', async () => {
    await expect(oublierSecretIdp('T', absent)).rejects.toThrow('coffre_indisponible');
    await expect(oublierSecretIdp('T', refuse)).rejects.toThrow('jeton_refuse');
  });

  it('un refus du Worker n\'est pas masqué (pose, lecture)', async () => {
    await poser(mem.secrets);
    await expect(poser(refuse)).rejects.toThrow('jeton_refuse');
    await expect(idpPret(db, { slug: 'client' }, false, refuse)).rejects.toThrow('jeton_refuse');
  });
});
