/** Device flow (RFC 8628, VER-282, docs/CONTRAT-CLI.md §7) : attente, ralentissement, refus, expiration, usage unique. */
import { beforeEach, describe, expect, it } from 'vitest';

import { mcpResource } from '@/lib/mcp/config';
import { affichage, codeUtilisateur, decider, demanderAppareil, echangerAppareil, normaliserCodeUtilisateur } from '@/lib/mcp/device';
import { empreinte } from '@/lib/mcp/crypto';
import { OauthErreur, verifierAcces } from '@/lib/mcp/oauth';

import { fausseBase, type FausseBase } from './fausse-base';

const HUB_USER = '11111111-2222-3333-4444-555555555555';
const ORG = 'aaaaaaaa-0000-4000-8000-000000000001';

let db: FausseBase;

beforeEach(async () => {
  db = fausseBase();
  await db.oauthClient.create({ data: { clientId: 'veridian-cli', name: 'CLI Veridian', redirectUris: [] } });
  await db.user.create({ data: { id: 'u1', supabaseUserId: HUB_USER, email: 'client@exemple.fr', name: 'Client', emailVerified: new Date() } });
});

async function nouvelAppareil() {
  return demanderAppareil(db as never, { client_id: 'veridian-cli' });
}

/** Le code tapé par la personne doit retrouver l'appareil. */
async function approuver(user_code: string, autoriser = true) {
  return decider(db as never, { userCode: user_code, hubUserId: HUB_USER, orgs: [ORG], services: false, autoriser });
}

/** Pour tester le temps sans attendre : recule la dernière interrogation. */
function reculerInterrogation(deviceCode: string, ms: number) {
  const ligne = db.oauthDeviceCode.lignes.find((l) => l.deviceHash === empreinte(deviceCode))!;
  ligne.lastPollAt = new Date(Date.now() - ms);
}

describe('code utilisateur', () => {
  it('8 caractères sans 0, O, 1, I ; affiché XXXX-XXXX', () => {
    for (let i = 0; i < 200; i++) {
      const c = codeUtilisateur();
      expect(c).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
      expect(affichage(c)).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    }
  });

  it('la saisie tolère tirets, espaces et minuscules, et rejette les caractères ambigus', () => {
    expect(normaliserCodeUtilisateur('abcd-efgh')).toBe('ABCDEFGH');
    expect(normaliserCodeUtilisateur(' ABCD EFGH ')).toBe('ABCDEFGH');
    expect(normaliserCodeUtilisateur('ABCD0FGH')).toBeNull();
    expect(normaliserCodeUtilisateur('ABCD1FGH')).toBeNull();
    expect(normaliserCodeUtilisateur('ABCDEFG')).toBeNull();
  });
});

describe('demande d\'appareil', () => {
  it('rend les champs de la RFC 8628 avec 10 min et 5 s', async () => {
    const r = await nouvelAppareil();
    expect(r.device_code.startsWith('mcpd_')).toBe(true);
    expect(r.expires_in).toBe(600);
    expect(r.interval).toBe(5);
    expect(r.verification_uri).toMatch(/\/oauth\/device$/);
    expect(r.verification_uri_complete).toContain('user_code=');
  });

  it('client inconnu refusé, ressource étrangère refusée', async () => {
    await expect(demanderAppareil(db as never, { client_id: 'inconnu' })).rejects.toMatchObject({ code: 'invalid_client' });
    await expect(demanderAppareil(db as never, { client_id: 'veridian-cli', resource: 'https://autre.example/mcp' })).rejects.toMatchObject({ code: 'invalid_target' });
  });

  it('seule l\'empreinte du code d\'appareil et du code utilisateur est stockée', async () => {
    const r = await nouvelAppareil();
    const ligne = db.oauthDeviceCode.lignes[0];
    expect(JSON.stringify(ligne)).not.toContain(r.device_code);
    expect(JSON.stringify(ligne)).not.toContain(r.user_code.replace('-', ''));
    expect(ligne.deviceHash).toBe(empreinte(r.device_code));
  });
});

describe('interrogation (grant device_code)', () => {
  const GRANT = { client_id: 'veridian-cli' };

  it('en attente : authorization_pending', async () => {
    const r = await nouvelAppareil();
    await expect(echangerAppareil(db as never, { ...GRANT, device_code: r.device_code })).rejects.toMatchObject({ code: 'authorization_pending' });
  });

  it('interrogation trop rapide : slow_down, et l\'intervalle s\'allonge', async () => {
    const r = await nouvelAppareil();
    await expect(echangerAppareil(db as never, { ...GRANT, device_code: r.device_code })).rejects.toMatchObject({ code: 'authorization_pending' });
    await expect(echangerAppareil(db as never, { ...GRANT, device_code: r.device_code })).rejects.toMatchObject({ code: 'slow_down' });
    expect(db.oauthDeviceCode.lignes[0].intervalS).toBe(10);
  });

  it('refus de la personne : access_denied', async () => {
    const r = await nouvelAppareil();
    await approuver(r.user_code, false);
    reculerInterrogation(r.device_code, 60_000);
    await expect(echangerAppareil(db as never, { ...GRANT, device_code: r.device_code })).rejects.toMatchObject({ code: 'access_denied' });
  });

  it('code expiré : expired_token', async () => {
    const r = await nouvelAppareil();
    db.oauthDeviceCode.lignes[0].expiresAt = new Date(Date.now() - 1000);
    await expect(echangerAppareil(db as never, { ...GRANT, device_code: r.device_code })).rejects.toMatchObject({ code: 'expired_token' });
  });

  it('approuvé : jeton mcpt_ valable à la porte, puis usage unique', async () => {
    const r = await nouvelAppareil();
    await approuver(r.user_code);
    reculerInterrogation(r.device_code, 60_000);
    const jetons = await echangerAppareil(db as never, { ...GRANT, device_code: r.device_code });
    expect(jetons.access_token.startsWith('mcpt_')).toBe(true);
    expect(jetons.refresh_token.startsWith('mcpr_')).toBe(true);
    const acces = await verifierAcces(db as never, jetons.access_token);
    expect(acces?.hubUserId).toBe(HUB_USER);
    expect(acces?.preuve).toEqual({ par: 'jeton', orgs: [ORG] });
    expect(db.oauthToken.lignes.every((t) => t.resource === mcpResource())).toBe(true);
    reculerInterrogation(r.device_code, 60_000);
    await expect(echangerAppareil(db as never, { ...GRANT, device_code: r.device_code })).rejects.toBeInstanceOf(OauthErreur);
  });

  it('un autre client ne peut pas échanger ce code', async () => {
    const r = await nouvelAppareil();
    await expect(echangerAppareil(db as never, { client_id: 'autre', device_code: r.device_code })).rejects.toMatchObject({ code: 'invalid_grant' });
  });
});

describe('décision sur /oauth/device', () => {
  it('un code inconnu ou expiré est refusé net', async () => {
    expect(await approuver('ZZZZ-ZZZZ')).toMatchObject({ ok: false, erreur: 'code_inconnu_ou_expire' });
    const r = await nouvelAppareil();
    db.oauthDeviceCode.lignes[0].expiresAt = new Date(Date.now() - 1000);
    expect(await approuver(r.user_code)).toMatchObject({ ok: false, erreur: 'code_inconnu_ou_expire' });
  });

  it('une décision ne se prend qu\'une fois', async () => {
    const r = await nouvelAppareil();
    expect(await approuver(r.user_code)).toMatchObject({ ok: true });
    expect(await approuver(r.user_code, false)).toMatchObject({ ok: false, erreur: 'deja_traite' });
  });
});
