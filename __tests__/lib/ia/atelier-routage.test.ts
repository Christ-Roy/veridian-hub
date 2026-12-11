// @vitest-environment node
/**
 * Décision A : chaque tenant ouvert a son atelier ; le Hub n'envoie jamais un tenant vers l'atelier d'un autre,
 * et il n'y a plus d'atelier commun (D2, 23/11) : un tenant sans atelier propre n'en a aucun.
 */
import { createHmac } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { adresseAtelierDuTenant, atelierConfigure, cleAtelier, ECHEANCE_CLE_COMMUNE, suffixeAtelier, vientDeLAtelier } from '@/lib/ia/atelier';

const dir = mkdtempSync(path.join(tmpdir(), 'ateliers-'));
const fichier = path.join(dir, 'ateliers');
writeFileSync(fichier, 'hub-atelier-8fa7e09d http://100.96.29.49:24001\nhub-atelier-359b76d5 http://100.96.29.49:24002\n');
const SECRET = 's'.repeat(40);
const env = { ATELIER_PAR_TENANT_FICHIER: fichier, ATELIER_SECRET: SECRET } as NodeJS.ProcessEnv;
const TEST = '8fa7e09d-e620-422c-bbc4-76fd66cf46e8';
const ROBERT = '359b76d5-bab7-4773-a889-cf4cf0248869';
const AUTRE = 'aaaaaaaa-0000-4000-8000-000000000000';

describe('routage vers l\'atelier du tenant', () => {
  it('suffixe : 8 premiers caractères hexadécimaux, en minuscules', () => {
    expect(suffixeAtelier('8FA7E09D-e620-422c-bbc4-76fd66cf46e8')).toBe('8fa7e09d');
  });

  it('chaque tenant ouvert va à SON atelier (fichier rendu, repli des ateliers statiques)', async () => {
    expect(await adresseAtelierDuTenant(TEST, env)).toBe('http://100.96.29.49:24001');
    expect(await adresseAtelierDuTenant(ROBERT, env)).toBe('http://100.96.29.49:24002');
  });

  it('un tenant sans atelier propre : aucun atelier, jamais celui d\'un autre ni un atelier commun', async () => {
    expect(await adresseAtelierDuTenant(AUTRE, { ...env, ATELIER_URL: 'http://commun:1' } as NodeJS.ProcessEnv)).toBeUndefined();
    expect(await atelierConfigure(AUTRE, env)).toBe(false);
  });

  it('fichier des ateliers absent ou pas encore rendu : aucun atelier', async () => {
    expect(await adresseAtelierDuTenant(TEST, { ATELIER_SECRET: SECRET } as NodeJS.ProcessEnv)).toBeUndefined();
    expect(await adresseAtelierDuTenant(TEST, { ...env, ATELIER_PAR_TENANT_FICHIER: path.join(dir, 'absent') } as NodeJS.ProcessEnv)).toBeUndefined();
  });

  it('configuré : seulement pour un tenant qui a son atelier, et jamais sans tenant', async () => {
    expect(await atelierConfigure(TEST, env)).toBe(true);
    expect(await atelierConfigure(null, env)).toBe(false);
    expect(await atelierConfigure(TEST, { ...env, ATELIER_SECRET: 'court' } as NodeJS.ProcessEnv)).toBe(false);
  });
});

describe('signature des appels de l\'atelier : la clé de SON tenant (chasse sécu, 30/11)', () => {
  const NOW = ECHEANCE_CLE_COMMUNE + 60_000; // après la fenêtre de passage : seule la clé du tenant vaut
  const AVANT = ECHEANCE_CLE_COMMUNE - 60_000;
  const e = { ATELIER_SECRET: SECRET } as NodeJS.ProcessEnv;
  const corpsDe = (tenantId: string) => JSON.stringify({ tenantId, hubUserId: 'h', sessionId: 's', nom: 'chercher_outils' });
  const signer = (corps: string, cle: string, ts: string) =>
    new Headers({ 'x-veridian-timestamp': ts, 'x-veridian-atelier-signature': createHmac('sha256', cle).update(`${ts}.${corps}`).digest('hex') });

  it('clé dérivée : sha256("<maître>:<t8>") en hexadécimal, la même que le gabarit Nomad (sha256Hex)', async () => {
    const { createHash } = await import('node:crypto');
    expect(cleAtelier(SECRET, TEST)).toBe(createHash('sha256').update(`${SECRET}:8fa7e09d`).digest('hex'));
    expect(cleAtelier(SECRET, TEST)).not.toBe(cleAtelier(SECRET, ROBERT));
  });

  it('valide avec la clé du tenant annoncé, sans aucune adresse d\'atelier', () => {
    const c = corpsDe(TEST);
    expect(vientDeLAtelier(signer(c, cleAtelier(SECRET, TEST), String(NOW)), c, e, NOW)).toBe(true);
  });

  it('un atelier ne signe pas pour un autre tenant : la clé de A est refusée pour un corps de B', () => {
    const c = corpsDe(ROBERT);
    expect(vientDeLAtelier(signer(c, cleAtelier(SECRET, TEST), String(NOW)), c, e, NOW)).toBe(false);
  });

  it('le secret maître : accepté pendant la fenêtre de passage, refusé après', () => {
    const c = corpsDe(TEST);
    expect(vientDeLAtelier(signer(c, SECRET, String(AVANT)), c, e, AVANT)).toBe(true);
    expect(vientDeLAtelier(signer(c, SECRET, String(NOW)), c, e, NOW)).toBe(false);
  });

  it('refusée : autre secret, corps changé, sans tenant, horodatage vieux, secret absent', () => {
    const c = corpsDe(TEST);
    const k = cleAtelier(SECRET, TEST);
    expect(vientDeLAtelier(signer(c, cleAtelier('z'.repeat(40), TEST), String(NOW)), c, e, NOW)).toBe(false);
    expect(vientDeLAtelier(signer(c, k, String(NOW)), corpsDe(TEST).replace('chercher', 'executer'), e, NOW)).toBe(false);
    expect(vientDeLAtelier(signer('{}', k, String(NOW)), '{}', e, NOW)).toBe(false);
    expect(vientDeLAtelier(signer(c, k, String(NOW - 6 * 60_000)), c, e, NOW)).toBe(false);
    expect(vientDeLAtelier(signer(c, k, String(NOW)), c, {} as NodeJS.ProcessEnv, NOW)).toBe(false);
  });
});

describe('cadre (c) : le tour part avec l\'intention du Hub, jusqu\'à l\'atelier', () => {
  it('appelerAtelier(\'/tour\') joint une intention valide pour CE tour ; l\'espace voyage dans chaque appel', async () => {
    const http = await import('node:http');
    // @ts-expect-error module .mjs sans déclaration de types
    const { verifierIntention } = await import('../../../atelier/regles.mjs');
    const recus: Record<string, unknown>[] = [];
    const s = http.createServer((req, res) => {
      let b = '';
      req.on('data', (d) => (b += d));
      req.on('end', () => {
        recus.push(JSON.parse(b));
        res.end('{}');
      });
    });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    try {
      const f = path.join(dir, 'ateliers-local');
      writeFileSync(f, `hub-atelier-359b76d5 http://127.0.0.1:${(s.address() as { port: number }).port}\n`);
      const e = { ATELIER_PAR_TENANT_FICHIER: f, ATELIER_SECRET: SECRET } as NodeJS.ProcessEnv;
      const { appelerAtelier } = await import('@/lib/ia/atelier');
      const tour = { hubUserId: '53245ae1-6bf8-4ec6-870f-32d75b7c0281', tenantId: ROBERT, sessionId: 's-1', nouvelle: true, message: 'q' };
      await appelerAtelier('/tour', tour, { env: e, tenantId: ROBERT });
      // L'intention est signée avec la clé du tenant : l'atelier la vérifie avec la sienne, jamais avec le maître.
      expect(verifierIntention(cleAtelier(SECRET, ROBERT), recus[0].intention, recus[0]).ok).toBe(true);
      expect(verifierIntention(SECRET, recus[0].intention, recus[0]).ok).toBe(false);
      await appelerAtelier('/connexion/statut', { hubUserId: tour.hubUserId }, { env: e, tenantId: ROBERT });
      expect(recus[1]).toEqual({ hubUserId: tour.hubUserId, tenantId: ROBERT });
      await expect(appelerAtelier('/tour', { ...tour, tenantId: TEST }, { env: e, tenantId: ROBERT })).rejects.toThrow('atelier_tenant_incoherent');
    } finally {
      s.close();
    }
  });
});

describe('passage à la clé par tenant : un atelier encore au secret maître', () => {
  afterEach(() => vi.useRealTimers());
  const atelierAuMaitre = async () => {
    const http = await import('node:http');
    const vus: string[] = [];
    const s = http.createServer((req, res) => {
      let b = '';
      req.on('data', (d) => (b += d));
      req.on('end', () => {
        const ts = String(req.headers['x-veridian-timestamp']);
        const ok = createHmac('sha256', SECRET).update(`${ts}.${b}`).digest('hex') === req.headers['x-veridian-atelier-signature'];
        vus.push(ok ? 'maitre' : 'autre');
        res.statusCode = ok ? 200 : 401;
        res.end('{}');
      });
    });
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const f = path.join(dir, `ateliers-maitre-${Math.random()}`);
    writeFileSync(f, `hub-atelier-359b76d5 http://127.0.0.1:${(s.address() as { port: number }).port}\n`);
    return { s, vus, e: { ATELIER_PAR_TENANT_FICHIER: f, ATELIER_SECRET: SECRET } as NodeJS.ProcessEnv };
  };

  it('pendant la fenêtre : la clé du tenant d\'abord, refusée, puis le maître ; après : la clé seule, le refus reste', async () => {
    const { appelerAtelier } = await import('@/lib/ia/atelier');
    const a = await atelierAuMaitre();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(ECHEANCE_CLE_COMMUNE - 60_000);
      expect((await appelerAtelier('/connexion/statut', { hubUserId: 'h' }, { env: a.e, tenantId: ROBERT })).status).toBe(200);
      expect(a.vus).toEqual(['autre', 'maitre']);
      vi.setSystemTime(ECHEANCE_CLE_COMMUNE + 60_000);
      expect((await appelerAtelier('/connexion/statut', { hubUserId: 'h' }, { env: a.e, tenantId: ROBERT })).status).toBe(401);
      expect(a.vus).toEqual(['autre', 'maitre', 'autre']);
    } finally {
      a.s.close();
    }
  });
});
