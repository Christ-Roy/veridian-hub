// @vitest-environment node
/**
 * La naissance d'un atelier (VER-278), contre un Nomad simulé servi sur un vrai socket Unix (la Task API :
 * ${NOMAD_SECRETS_DIR}/api.sock) : dispatch au contrat de l'infra, idempotence (un job vivant à la méta du tenant n'est
 * jamais doublé), plafond global, refus sans jeton, sans socket ou sans image, adresse lue au catalogue avec cache.
 */
import { mkdtempSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { adresseAtelierDuTenant, atelierConfigure } from '@/lib/ia/atelier';
import { adresseAuCatalogue, connecterAtelier, etatAtelier, oublierCacheAteliers } from '@/lib/ia/atelier-dispatch';

const T = '359b76d5-bab7-4773-a889-cf4cf0248869';
type Job = { ID: string; ParentID: string; Status: string; Meta: Record<string, string> };
type Requete = { methode: string; chemin: string; jeton: string | undefined; corps: unknown };

let nomad: { jobs: Job[]; services: Record<string, unknown[]>; requetes: Requete[]; refuser?: number };
let serveur: http.Server;
let env: NodeJS.ProcessEnv;

beforeEach(async () => {
  oublierCacheAteliers();
  nomad = { jobs: [], services: {}, requetes: [] };
  const secrets = mkdtempSync(path.join(tmpdir(), 'secrets-'));
  serveur = http.createServer((req, res) => {
    let brut = '';
    req.on('data', (d) => (brut += d));
    req.on('end', () => {
      const u = new URL(req.url ?? '/', 'http://localhost');
      nomad.requetes.push({ methode: req.method ?? '', chemin: `${u.pathname}${u.search}`, jeton: req.headers['x-nomad-token'] as string | undefined, corps: brut ? JSON.parse(brut) : null });
      const json = (s: number, o: unknown) => {
        res.writeHead(s, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(o));
      };
      if (nomad.refuser) return json(nomad.refuser, { error: 'Permission denied' });
      if (u.searchParams.get('namespace') !== 'ateliers') return json(404, {});
      if (req.method === 'GET' && u.pathname === '/v1/jobs') return json(200, nomad.jobs.filter((j) => j.ID.startsWith(u.searchParams.get('prefix') ?? '')).map((j) => (u.searchParams.get('meta') === 'true' ? j : { ...j, Meta: undefined })));
      if (req.method === 'POST' && u.pathname === '/v1/job/hub-atelier/dispatch') {
        const c = JSON.parse(brut) as { Meta: Record<string, string>; IdempotencyToken?: string };
        const deja = nomad.jobs.find((j) => (j as Job & { jeton?: string }).jeton === c.IdempotencyToken);
        if (deja) return json(200, { DispatchedJobID: deja.ID });
        const id = `hub-atelier/dispatch-${1795400000 + nomad.jobs.length}-${String(nomad.jobs.length).padStart(8, '0')}`;
        nomad.jobs.push({ ID: id, ParentID: 'hub-atelier', Status: 'pending', Meta: c.Meta, jeton: c.IdempotencyToken } as Job);
        return json(200, { DispatchedJobID: id, EvalID: 'e' });
      }
      const s = /^\/v1\/service\/(.+)$/.exec(u.pathname);
      if (req.method === 'GET' && s) return json(200, nomad.services[s[1]] ?? []);
      return json(404, {});
    });
  });
  await new Promise<void>((r) => serveur.listen(path.join(secrets, 'api.sock'), r));
  env = { NOMAD_SECRETS_DIR: secrets, NOMAD_TOKEN: 'jwt-de-la-workload-identity', HUB_IMAGE_TAG: 'main-abc1234', ATELIER_SECRET: 's'.repeat(40) } as NodeJS.ProcessEnv;
});
afterEach(() => serveur.close());

const db = (metadata: unknown = {}, memeSuffixe = 1, plans: { notifusePlan?: string | null; prospectionPlan?: string | null } = {}) => ({
  tenant: { findUnique: async () => ({ id: T, deletedAt: null, metadata, notifusePlan: 'free', prospectionPlan: null, ...plans }), count: async () => memeSuffixe },
});
const sansAdresse = async () => undefined;
const dispatchs = () => nomad.requetes.filter((r) => r.methode === 'POST');

describe('connecterAtelier : la naissance au clic', () => {
  it('aucun atelier : un dispatch au contrat (job, namespace, Meta tenant + image_tag, Workload Identity par le socket)', async () => {
    const r = await connecterAtelier(db() as never, T, sansAdresse, { env });
    expect(r).toMatchObject({ ok: true, etat: 'naissance', dispatche: true });
    expect(dispatchs()).toHaveLength(1);
    const d = dispatchs()[0];
    expect(d.chemin).toBe('/v1/job/hub-atelier/dispatch?namespace=ateliers');
    expect(d.jeton).toBe('jwt-de-la-workload-identity');
    expect(d.corps).toMatchObject({ Meta: { tenant: '359b76d5', image_tag: 'main-abc1234', quota_mo: '200' } });
  });

  it('Meta quota_mo = plafondAtelierMo du plan du tenant (le plus généreux de ses plans)', async () => {
    await connecterAtelier(db({ crm_plan: 'business' }) as never, T, sansAdresse, { env });
    expect((dispatchs()[0].corps as { Meta: Record<string, string> }).Meta.quota_mo).toBe('1024');
    nomad.jobs[0].Status = 'dead';
    await connecterAtelier(db({ crm_plan: 'business' }, 1, { notifusePlan: 'enterprise' }) as never, T, sansAdresse, { env });
    expect((dispatchs()[1].corps as { Meta: Record<string, string> }).Meta.quota_mo).toBe('2560');
  });

  it('idempotent : un job vivant à la méta du tenant n\'est jamais redispatché, deux clics = un atelier', async () => {
    const [a, b] = await Promise.all([connecterAtelier(db() as never, T, sansAdresse, { env }), connecterAtelier(db() as never, T, sansAdresse, { env })]);
    expect(nomad.jobs).toHaveLength(1);
    expect(a.ok && b.ok && a.etat === 'naissance' && b.etat === 'naissance' && a.job === b.job).toBe(true);
    const c = await connecterAtelier(db() as never, T, sansAdresse, { env });
    expect(c).toMatchObject({ ok: true, etat: 'naissance', dispatche: false });
    expect(nomad.jobs).toHaveLength(1);
    nomad.jobs[0].Status = 'running';
    expect(await connecterAtelier(db() as never, T, sansAdresse, { env })).toMatchObject({ etat: 'naissance', dispatche: false });
    expect(nomad.jobs).toHaveLength(1);
  });

  it('un atelier fini (dead, encore gardé par Nomad) : un nouveau naît, jamais l\'ancien rendu', async () => {
    await connecterAtelier(db() as never, T, sansAdresse, { env });
    nomad.jobs[0].Status = 'dead';
    const r = await connecterAtelier(db() as never, T, sansAdresse, { env });
    expect(r).toMatchObject({ ok: true, etat: 'naissance', dispatche: true });
    expect(nomad.jobs).toHaveLength(2);
    expect(r.ok && r.etat === 'naissance' && r.job).toBe(nomad.jobs[1].ID);
  });

  it('le job vivant d\'un AUTRE tenant ne compte pas pour celui-ci', async () => {
    nomad.jobs.push({ ID: 'hub-atelier/dispatch-1-aaaaaaaa', ParentID: 'hub-atelier', Status: 'running', Meta: { tenant: 'aaaaaaaa' } });
    expect(await connecterAtelier(db() as never, T, sansAdresse, { env })).toMatchObject({ dispatche: true });
  });

  it('déjà né : aucun appel à Nomad', async () => {
    expect(await connecterAtelier(db() as never, T, async () => 'http://10.0.0.1:24001', { env })).toEqual({ ok: true, etat: 'ne', adresse: 'http://10.0.0.1:24001' });
    expect(nomad.requetes).toEqual([]);
  });

  it('plafond global atteint : 503 capacite_ateliers, aucun dispatch', async () => {
    for (let i = 0; i < 3; i++) nomad.jobs.push({ ID: `hub-atelier/dispatch-${i}-0000000${i}`, ParentID: 'hub-atelier', Status: 'running', Meta: { tenant: `0000000${i}` } });
    expect(await connecterAtelier(db() as never, T, sansAdresse, { env: { ...env, ATELIERS_MAX: '3' } })).toEqual({ ok: false, statut: 503, code: 'capacite_ateliers' });
    expect(dispatchs()).toEqual([]);
  });

  it('ni jeton, ni socket, ni image : 503 et aucun dispatch', async () => {
    const sans = (e: Partial<NodeJS.ProcessEnv>) => connecterAtelier(db() as never, T, sansAdresse, { env: { ...env, ...e } as NodeJS.ProcessEnv });
    expect(await sans({ NOMAD_TOKEN: '' })).toMatchObject({ statut: 503, code: 'nomad_non_configure' });
    expect(await sans({ NOMAD_SECRETS_DIR: '/inexistant' })).toMatchObject({ statut: 503, code: 'nomad_non_configure' });
    expect(await sans({ HUB_IMAGE_TAG: '' })).toMatchObject({ statut: 503, code: 'image_inconnue' });
    expect(nomad.requetes).toEqual([]);
  });

  it('Nomad refuse le jeton : 503 nomad_refuse, aucun dispatch', async () => {
    nomad.refuser = 403;
    expect(await connecterAtelier(db() as never, T, sansAdresse, { env })).toEqual({ ok: false, statut: 503, code: 'nomad_refuse' });
    expect(dispatchs()).toHaveLength(0);
  });

  it('coupé par un admin, ou suffixe partagé avec un autre tenant : refus sans Nomad', async () => {
    expect(await connecterAtelier(db({ ia_atelier: { coupe: true } }) as never, T, sansAdresse, { env })).toMatchObject({ statut: 403, code: 'atelier_coupe' });
    expect(await connecterAtelier(db({}, 2) as never, T, sansAdresse, { env })).toMatchObject({ statut: 409, code: 'suffixe_partage' });
    expect(nomad.requetes).toEqual([]);
  });

  it('NOMAD_ADDR posé (essais) : utilisé à la place du socket', async () => {
    const tcp = http.createServer((req, res) => serveur.emit('request', req, res));
    await new Promise<void>((r) => tcp.listen(0, '127.0.0.1', r));
    try {
      const port = (tcp.address() as { port: number }).port;
      const r = await connecterAtelier(db() as never, T, sansAdresse, { env: { ...env, NOMAD_SECRETS_DIR: '', NOMAD_ADDR: `http://127.0.0.1:${port}` } as NodeJS.ProcessEnv });
      expect(r).toMatchObject({ ok: true, dispatche: true });
    } finally {
      tcp.close();
    }
  });
});

describe('l\'adresse d\'un atelier né', () => {
  const inscription = (Port: number, ModifyIndex = 1) => ({ ServiceName: 'hub-atelier-359b76d5', Address: '100.96.29.49', Port, ModifyIndex });

  it('lue au catalogue (namespace ateliers), la plus récente, puis gardée 30 s', async () => {
    nomad.services['hub-atelier-359b76d5'] = [inscription(24001, 1), inscription(24009, 7)];
    expect(await adresseAuCatalogue(T, env, { maintenant: 1_000 })).toBe('http://100.96.29.49:24009');
    expect(nomad.requetes[0].chemin).toBe('/v1/service/hub-atelier-359b76d5?namespace=ateliers');
    nomad.services['hub-atelier-359b76d5'] = [];
    expect(await adresseAuCatalogue(T, env, { maintenant: 20_000 })).toBe('http://100.96.29.49:24009');
    expect(await adresseAuCatalogue(T, env, { maintenant: 32_000 })).toBeUndefined();
  });

  it('un « absent » en cache ne fait pas conclure : l\'atelier né entre-temps (vu par l\'autre copie) est relu au catalogue', async () => {
    expect(await adresseAuCatalogue(T, env)).toBeUndefined(); // cette copie a lu juste avant la naissance : « absent » gardé 5 s
    nomad.services['hub-atelier-359b76d5'] = [inscription(24009, 7)];
    expect(await atelierConfigure(T, env)).toBe(true);
  });

  it('jamais l\'inscription d\'un autre service', async () => {
    nomad.services['hub-atelier-359b76d5'] = [{ ...inscription(24001), ServiceName: 'hub-atelier-aaaaaaaa' }];
    expect(await adresseAuCatalogue(T, env)).toBeUndefined();
  });

  it('catalogue d\'abord, fichier rendu en repli (ateliers statiques d\'avant la bascule)', async () => {
    const f = path.join(mkdtempSync(path.join(tmpdir(), 'ateliers-')), 'ateliers');
    writeFileSync(f, 'hub-atelier-359b76d5 http://statique:24002\n');
    const e = { ...env, ATELIER_PAR_TENANT_FICHIER: f } as NodeJS.ProcessEnv;
    expect(await adresseAtelierDuTenant(T, e)).toBe('http://statique:24002');
    nomad.services['hub-atelier-359b76d5'] = [inscription(24003)];
    expect(await adresseAtelierDuTenant(T, e, { frais: true })).toBe('http://100.96.29.49:24003');
  });

  it('etatAtelier : né, en naissance (job vivant à sa méta), rien ; sans rien créer', async () => {
    expect(await etatAtelier(db() as never, T, sansAdresse, env)).toBe('rien');
    nomad.jobs.push({ ID: 'hub-atelier/dispatch-1-00000001', ParentID: 'hub-atelier', Status: 'pending', Meta: { tenant: '359b76d5' } });
    expect(await etatAtelier(db() as never, T, sansAdresse, env)).toBe('naissance');
    expect(await etatAtelier(db() as never, T, async () => 'http://x:1', env)).toBe('ne');
    expect(dispatchs()).toEqual([]);
  });
});

describe('le comptage des tenants d\'un même suffixe (500 en prod le 30/11 : `startsWith` refusé sur une colonne UUID)', () => {
  it('le filtre sur id n\'emploie que des opérateurs qu\'une colonne UUID accepte, avec des UUID valides', async () => {
    const { connecterAtelier, intervalleDuSuffixe } = await import('@/lib/ia/atelier-dispatch');
    let vu: { where?: { id?: Record<string, unknown> } } = {};
    const base = { tenant: { findUnique: async () => ({ id: T, deletedAt: null, metadata: {}, notifusePlan: 'free', prospectionPlan: null }), count: async (a: never) => ((vu = a), 1) } };
    await connecterAtelier(base as never, T, async () => 'http://10.0.0.1:1', { env: {} as NodeJS.ProcessEnv });
    const filtre = vu.where?.id ?? {};
    const OPERATEURS_UUID = ['equals', 'in', 'notIn', 'lt', 'lte', 'gt', 'gte', 'not'];
    expect(Object.keys(filtre).filter((k) => !OPERATEURS_UUID.includes(k))).toEqual([]);
    for (const v of Object.values(filtre)) expect(String(v)).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    const { gte, lte } = intervalleDuSuffixe('359b76d5');
    const dedans = (u: string) => u >= gte && u <= lte;
    expect(dedans('359b76d5-bab7-4773-a889-cf4cf0248869')).toBe(true);
    expect(dedans('359b76d6-0000-4000-8000-000000000000')).toBe(false);
    expect(dedans('359b76d4-ffff-4fff-bfff-ffffffffffff')).toBe(false);
  });
});

