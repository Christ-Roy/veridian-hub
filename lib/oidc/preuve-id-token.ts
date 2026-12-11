/**
 * Preuve de connexion OIDC présentée par une app (VER-275, bascule du rebond) : l'id_token frais que le Hub fournisseur
 * (`/oidc`) vient de lui remettre. Il remplace, pour les délégations, la session que le rebond lisait lui-même.
 *
 * Vérifié : signature ES256 sur le JWKS du fournisseur, émetteur `<hub>/oidc`, âge d'au plus 10 min, et audience = un client
 * OIDC ACTIF de l'app qui appelle (une app ne présente jamais l'id_token d'une autre). Rend la personne (`sub` = hub_user_id)
 * et les organisations que sa session ouvre (`veridian_orgs`, portée `veridian`, calculées par le Hub avec la règle du rebond : les
 * fermées n'y sont pas). Sans la portée `veridian`, aucune organisation : aucune poignée.
 */
import { createRemoteJWKSet, errors, jwtVerify, type JWTVerifyGetKey } from 'jose';

import { hubIssuer } from '@/lib/mcp/config';

export const AGE_MAX_S = 10 * 60;

export type PreuveOidc = { hubUserId: string; orgs: string[] };
export type RefusPreuve = { refus: 'id_token_invalide' | 'audience' | 'trop_ancien' };

let jwksDefaut: JWTVerifyGetKey | null = null;
const jwks = (env: NodeJS.ProcessEnv): JWTVerifyGetKey =>
  (jwksDefaut ??= createRemoteJWKSet(new URL(`${hubIssuer(env)}/oidc/jwks`), { cooldownDuration: 30_000, cacheMaxAge: 3_600_000 }));

export async function verifierIdToken(
  idToken: string,
  clientsDeLApp: readonly string[],
  deps: { cle?: JWTVerifyGetKey; env?: NodeJS.ProcessEnv; maintenant?: number } = {},
): Promise<PreuveOidc | RefusPreuve> {
  const env = deps.env ?? process.env;
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, deps.cle ?? jwks(env), {
      issuer: `${hubIssuer(env)}/oidc`,
      algorithms: ['ES256'],
      clockTolerance: 60,
      // L'âge se lit par jose (maxTokenAge) : le code du Hub ne lit jamais ce champ lui-même (garde contrat/revocation-sans-iat).
      maxTokenAge: AGE_MAX_S,
      currentDate: deps.maintenant ? new Date(deps.maintenant) : undefined,
    }));
  } catch (err) {
    return { refus: err instanceof errors.JWTExpired ? 'trop_ancien' : 'id_token_invalide' };
  }
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.some((a) => typeof a === 'string' && clientsDeLApp.includes(a))) return { refus: 'audience' };
  if (typeof payload.sub !== 'string' || !payload.sub) return { refus: 'id_token_invalide' };
  const brut = (payload as { veridian_orgs?: unknown }).veridian_orgs;
  const orgs = Array.isArray(brut)
    ? brut.map((o) => (o && typeof o === 'object' && typeof (o as { id?: unknown }).id === 'string' ? (o as { id: string }).id : null)).filter((x): x is string => !!x)
    : [];
  return { hubUserId: payload.sub, orgs };
}
