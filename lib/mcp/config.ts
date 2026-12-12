/** Constantes de la porte MCP du Hub (docs/CONTRAT-MCP.md). */

export const MCP_SCOPE = 'veridian';
export const ACCESS_TTL_S = 3600;
export const REFRESH_TTL_S = 30 * 86400;
export const CODE_TTL_S = 600;
/** Device flow (RFC 8628) : code à saisir, 10 min, interrogation toutes les 5 s. */
export const DEVICE_TTL_S = 600;
export const DEVICE_INTERVAL_S = 5;
/** Jeton d'app échangé (RFC 8693) : 15 min au plus, jamais plus long que le jeton d'accès qui l'a produit. */
export const ECHANGE_TTL_S = 900;

/** Audience du contrat → clé du registre `mcp_apps`, quand elles diffèrent (le CRM : `crm` au contrat, `twenty` au registre). */
export const CLE_REGISTRE: Readonly<Record<string, string>> = { crm: 'twenty' };
/** Compte de service : jeton de 1 h. */
export const SERVICE_TTL_S = 3600;
export const GRANTS_SUPPORTES = [
  'authorization_code',
  'refresh_token',
  'urn:ietf:params:oauth:grant-type:device_code',
  'urn:ietf:params:oauth:grant-type:token-exchange',
  'client_credentials',
] as const;
export const DOWNSTREAM_TTL_S = 300;
/** Plafond de texte rendu au client par appel d'outil. */
export const SORTIE_MAX_CAR = 16_000;
export const PROTOCOLES = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;

/** Émetteur OAuth = l'origine publique du Hub. */
export function hubIssuer(env: NodeJS.ProcessEnv = process.env): string {
  const brut = env.AUTH_URL || env.NEXT_PUBLIC_SITE_URL || 'https://app.veridian.site';
  return brut.replace(/\/+$/, '');
}

/** La ressource protégée (RFC 8707) : l'adresse de la porte. */
export function mcpResource(env: NodeJS.ProcessEnv = process.env): string {
  return `${hubIssuer(env)}/api/mcp`;
}

export function resourceMetadataUrl(env: NodeJS.ProcessEnv = process.env): string {
  return `${hubIssuer(env)}/.well-known/oauth-protected-resource`;
}

export function authorizationServerMetadata(env: NodeJS.ProcessEnv = process.env) {
  const iss = hubIssuer(env);
  return {
    issuer: iss,
    authorization_endpoint: `${iss}/oauth/authorize`,
    token_endpoint: `${iss}/api/oauth/token`,
    registration_endpoint: `${iss}/api/oauth/register`,
    revocation_endpoint: `${iss}/api/oauth/revoke`,
    device_authorization_endpoint: `${iss}/api/oauth/device_authorization`,
    userinfo_endpoint: `${iss}/api/oauth/userinfo`,
    jwks_uri: `${iss}/.well-known/jwks.json`,
    response_types_supported: ['code'],
    grant_types_supported: [...GRANTS_SUPPORTES],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [MCP_SCOPE],
    authorization_response_iss_parameter_supported: true,
  };
}

export function protectedResourceMetadata(env: NodeJS.ProcessEnv = process.env) {
  return {
    resource: mcpResource(env),
    authorization_servers: [hubIssuer(env)],
    scopes_supported: [MCP_SCOPE],
    bearer_methods_supported: ['header'],
    resource_name: 'Veridian',
  };
}

/** En-têtes CORS des points publics OAuth (aucun cookie n'y est lu). */
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
} as const;
