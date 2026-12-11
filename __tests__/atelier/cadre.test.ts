// @vitest-environment node
/**
 * Le cadre de Robert (29/11, VER-278), éprouvé sur le gardien réel de l'atelier (atelier/regles.mjs, servi en vrai HTTP) :
 * (a) binaire officiel non modifié, sinon rien n'est servi ; (c) `/tour` exige l'intention de l'utilisateur signée par le
 * Hub (60 s, jti unique, liée au tour) ; anti-rejeu des requêtes signées ; `/fermer` ; un atelier ne sert que son tenant.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { jetonIntention } from '@/lib/ia/atelier';
// @ts-expect-error module .mjs sans déclaration de types
import { BINAIRE_ATTENDU, controleur, signer, signerIntention, tenantDeLAtelier, verifierBinaire, verifierIntention } from '../../atelier/regles.mjs';

const SECRET = 's'.repeat(40);
const U = '53245ae1-6bf8-4ec6-870f-32d75b7c0281';
const T = '359b76d5-bab7-4773-a889-cf4cf0248869';
const S = '0b6a3c1e-9d2f-4a77-8a51-2f3b4c5d6e7f';
const tour = { hubUserId: U, tenantId: T, sessionId: S, nouvelle: true, message: 'bonjour' };

// ── (a) binaire officiel ──

function fauxPaquet(variante = 'linux-x64-musl', contenu = 'binaire officiel', version = BINAIRE_ATTENDU.paquet) {
  const dir = path.join(mkdtempSync(path.join(tmpdir(), 'sdk-')), 'node_modules', '@anthropic-ai', `claude-agent-sdk-${variante}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'claude'), contenu);
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: `@anthropic-ai/claude-agent-sdk-${variante}`, version }));
  return path.join(dir, 'claude');
}
const sha = (t: string) => createHash('sha256').update(t).digest('hex');
const attenduPour = (contenu: string) => ({ ...BINAIRE_ATTENDU, empreintes: { 'linux-x64-musl': sha(contenu) } });
const version = async () => `${BINAIRE_ATTENDU.version} (Claude Code)\n`;

describe('(a) le binaire officiel non modifié, ou rien', () => {
  it('le binaire attendu passe (empreinte lue en vrai sur le disque)', async () => {
    const c = fauxPaquet();
    expect(await verifierBinaire(c, { attendu: attenduPour('binaire officiel'), version })).toEqual({ ok: true, variante: 'linux-x64-musl' });
  });

  it('un octet changé : refusé (empreinte)', async () => {
    const c = fauxPaquet('linux-x64-musl', 'binaire officieL');
    expect(await verifierBinaire(c, { attendu: attenduPour('binaire officiel'), version })).toEqual({ ok: false, raison: 'empreinte' });
  });

  it('autre version du paquet, autre version affichée, hors paquet, absent : refusé', async () => {
    const a = attenduPour('binaire officiel');
    expect((await verifierBinaire(fauxPaquet('linux-x64-musl', 'binaire officiel', '0.3.331'), { attendu: a, version })).raison).toBe('version_paquet');
    expect((await verifierBinaire(fauxPaquet(), { attendu: a, version: async () => '2.1.999 (Claude Code)' })).raison).toBe('version_binaire');
    expect((await verifierBinaire('/usr/local/bin/claude', { attendu: a, version })).raison).toBe('binaire_hors_paquet');
    expect((await verifierBinaire(null, { attendu: a, version })).raison).toBe('binaire_introuvable');
  });

  it('les empreintes gravées sont celles des tarballs officiels 0.3.330, et le Dockerfile installe ce paquet', () => {
    expect(BINAIRE_ATTENDU.empreintes['linux-x64-musl']).toBe('510d57bbf077b49288b9f3b53b11324048f4c2da5dcb980563be82534980d621'); // check-no-secrets:allow (empreinte SHA-256 publique du tarball npm officiel)
    const docker = readFileSync('Dockerfile', 'utf8');
    expect(docker).toContain(`@anthropic-ai/claude-agent-sdk@${BINAIRE_ATTENDU.paquet}`);
    expect(docker).toContain('claude-agent-sdk-linux-x64-musl/claude');
  });
});

// ── (c) l'intention, et le gardien en vrai HTTP ──

describe('(c) l\'intention de l\'utilisateur', () => {
  const NOW = 1_795_400_000_000;
  it('le jeton du Hub (TypeScript) est accepté par l\'atelier (copies identiques)', () => {
    expect(verifierIntention(SECRET, jetonIntention(SECRET, tour, NOW), tour, NOW + 1_000).ok).toBe(true);
    expect(signerIntention(SECRET, tour, NOW, 'a1b2c3d4-0000-4000-8000-000000000000')).toBe(jetonIntention(SECRET, tour, NOW, 'a1b2c3d4-0000-4000-8000-000000000000'));
  });
  it('refusé : absent, autre secret, autre session, autre utilisateur, périmé (60 s), rejoué', () => {
    const j = jetonIntention(SECRET, tour, NOW);
    expect(verifierIntention(SECRET, undefined, tour, NOW).raison).toBe('intention_absente');
    expect(verifierIntention(SECRET, jetonIntention('z'.repeat(40), tour, NOW), tour, NOW).raison).toBe('intention_signature');
    expect(verifierIntention(SECRET, j, { ...tour, sessionId: 'autre' }, NOW).raison).toBe('intention_autre_tour');
    expect(verifierIntention(SECRET, j, { ...tour, hubUserId: '7aa7d4b4-3515-4101-9119-5bc2e6c9a651' }, NOW).raison).toBe('intention_autre_tour');
    expect(verifierIntention(SECRET, j, tour, NOW + 61_000).raison).toBe('intention_perimee');
    const vus = new Map();
    expect(verifierIntention(SECRET, j, tour, NOW, vus).ok).toBe(true);
    expect(verifierIntention(SECRET, j, tour, NOW + 1_000, vus).raison).toBe('intention_rejouee');
  });
});

const ouverts: http.Server[] = [];
afterEach(() => ouverts.splice(0).forEach((s) => s.close()));

async function atelier(o: { conformite?: object; tenant?: string | null } = {}) {
  const appels: string[] = [];
  const route = (nom: string) => async (res: http.ServerResponse) => {
    appels.push(nom);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  };
  const s = http.createServer(
    controleur({
      secret: SECRET,
      conformite: o.conformite ?? { ok: true, variante: 'linux-x64-musl' },
      protege: () => true,
      tenant: o.tenant === undefined ? '359b76d5' : o.tenant,
      routes: { '/tour': route('tour'), '/fermer': route('fermer'), '/connexion/statut': route('statut') },
    }),
  );
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  ouverts.push(s);
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const envoyer = async (chemin: string, corps: object, signature = signer(SECRET, JSON.stringify(corps))) => {
    const r = await fetch(`${base}${chemin}`, { method: 'POST', headers: { 'X-Veridian-Timestamp': signature.ts, 'X-Veridian-Atelier-Signature': signature.sig }, body: JSON.stringify(corps) });
    return { statut: r.status, j: (await r.json()) as { error?: string; raison?: string; status?: string } };
  };
  return { appels, envoyer, base };
}

describe('le gardien de l\'atelier (vrai HTTP)', () => {
  it('/tour sans intention : 403, le binaire n\'est jamais lancé', async () => {
    const a = await atelier();
    const r = await a.envoyer('/tour', tour);
    expect([r.statut, r.j.error, r.j.raison]).toEqual([403, 'intention_refusee', 'intention_absente']);
    expect(a.appels).toEqual([]);
  });

  it('/tour avec l\'intention du Hub : servi une fois ; la même intention dans une autre requête : refusée', async () => {
    const a = await atelier();
    const corps = { ...tour, intention: jetonIntention(SECRET, tour) };
    expect((await a.envoyer('/tour', corps)).statut).toBe(200);
    expect(a.appels).toEqual(['tour']);
    const rejouee = await a.envoyer('/tour', corps, signer(SECRET, JSON.stringify(corps), String(Date.now() + 1)));
    expect([rejouee.statut, rejouee.j.raison]).toEqual([403, 'intention_rejouee']);
    expect(a.appels).toEqual(['tour']);
  });

  it('une requête signée rejouée telle quelle : 401 rejeu', async () => {
    const a = await atelier();
    const corps = { hubUserId: U, tenantId: T };
    const sig = signer(SECRET, JSON.stringify(corps));
    expect((await a.envoyer('/connexion/statut', corps, sig)).statut).toBe(200);
    expect(await a.envoyer('/connexion/statut', corps, sig)).toEqual({ statut: 401, j: { error: 'rejeu' } });
  });

  it('signature fausse ou périmée : 401', async () => {
    const a = await atelier();
    expect((await a.envoyer('/fermer', { tenantId: T }, signer('z'.repeat(40), JSON.stringify({ tenantId: T })))).statut).toBe(401);
    expect((await a.envoyer('/fermer', { tenantId: T }, signer(SECRET, JSON.stringify({ tenantId: T }), String(Date.now() - 6 * 60_000)))).statut).toBe(401);
    expect(a.appels).toEqual([]);
  });

  it('un atelier ne sert que son tenant', async () => {
    const a = await atelier();
    const autre = { ...tour, tenantId: 'aaaaaaaa-0000-4000-8000-000000000000' };
    expect((await a.envoyer('/tour', { ...autre, intention: jetonIntention(SECRET, autre) })).j.error).toBe('tenant_etranger');
    expect((await a.envoyer('/fermer', { tenantId: 'aaaaaaaa-0000-4000-8000-000000000000' })).statut).toBe(403);
    expect(a.appels).toEqual([]);
    expect(tenantDeLAtelier({ NOMAD_META_tenant: '359B76D5' })).toBe('359b76d5');
    expect(tenantDeLAtelier({})).toBeNull();
  });

  it('/fermer signé : servi', async () => {
    const a = await atelier();
    expect((await a.envoyer('/fermer', { tenantId: T, nonce: 'n1' })).statut).toBe(200);
    expect(a.appels).toEqual(['fermer']);
  });

  it('binaire non conforme : santé 503 et toute route 503, /tour compris', async () => {
    const a = await atelier({ conformite: { ok: false, raison: 'empreinte' } });
    const sante = await fetch(`${a.base}/sante`);
    expect(sante.status).toBe(503);
    expect(await sante.json()).toEqual({ status: 'binaire_non_conforme', raison: 'empreinte' });
    const r = await a.envoyer('/tour', { ...tour, intention: jetonIntention(SECRET, tour) });
    expect([r.statut, r.j.error]).toEqual([503, 'binaire_non_conforme']);
    expect(a.appels).toEqual([]);
  });
});
