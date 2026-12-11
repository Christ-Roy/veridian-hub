/** Secrets des clients OIDC chiffrés au repos : aller-retour, format figé lu par hub-oidc, altération et clé changée détectées. */
import { createDecipheriv, hkdfSync } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { chiffrerSecret, dechiffrerSecret, genererClientId, genererSecret } from '@/lib/oidc/secrets-clients';

const env = { AUTH_SECRET: 'secret-de-test-assez-long-pour-hkdf-0123456789' } as NodeJS.ProcessEnv;

describe('secrets des clients OIDC', () => {
  it('aller-retour', () => {
    const s = genererSecret();
    expect(dechiffrerSecret(chiffrerSecret(s, env), env)).toBe(s);
  });

  it('format : base64url(iv 12 o) . base64url(chiffré || étiquette 16 o), déchiffrable avec la clé HKDF « veridian-oidc-clients », sans AAD', () => {
    const scelle = chiffrerSecret('abc', env);
    const [iv, reste] = scelle.split('.');
    expect(scelle.split('.')).toHaveLength(2);
    expect(Buffer.from(iv, 'base64url')).toHaveLength(12);
    const tout = Buffer.from(reste, 'base64url');
    expect(tout).toHaveLength(3 + 16);
    const k = Buffer.from(hkdfSync('sha256', Buffer.from(env.AUTH_SECRET!, 'utf8'), Buffer.alloc(0), 'veridian-oidc-clients', 32));
    const d = createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64url'));
    d.setAuthTag(tout.subarray(3));
    expect(Buffer.concat([d.update(tout.subarray(0, 3)), d.final()]).toString()).toBe('abc');
  });

  it('deux chiffrements du même secret diffèrent (IV aléatoire)', () => {
    expect(chiffrerSecret('x', env)).not.toBe(chiffrerSecret('x', env));
  });

  it('un octet altéré (chiffré, étiquette ou IV) : refusé', () => {
    const scelle = chiffrerSecret('secret-client', env);
    const [iv, reste] = scelle.split('.');
    const b = Buffer.from(reste, 'base64url');
    for (const i of [0, b.length - 1]) {
      const c = Buffer.from(b);
      c[i] ^= 1;
      expect(() => dechiffrerSecret(`${iv}.${c.toString('base64url')}`, env)).toThrow();
    }
    const v = Buffer.from(iv, 'base64url');
    v[0] ^= 1;
    expect(() => dechiffrerSecret(`${v.toString('base64url')}.${reste}`, env)).toThrow();
  });

  it('AUTH_SECRET changée : illisible ; format inconnu : refusé', () => {
    const scelle = chiffrerSecret('secret-client', env);
    expect(() => dechiffrerSecret(scelle, { AUTH_SECRET: 'autre-secret-0123456789-0123456789-xx' } as NodeJS.ProcessEnv)).toThrow();
    expect(() => dechiffrerSecret('pas-un-scelle', env)).toThrow();
    expect(() => dechiffrerSecret('a.b.c', env)).toThrow();
  });

  it('secret de 256 bits, identifiant préfixé par l’app', () => {
    expect(Buffer.from(genererSecret(), 'base64url')).toHaveLength(32);
    expect(genererClientId('analytics')).toMatch(/^analytics-[A-Za-z0-9]{12}$/);
  });
});
