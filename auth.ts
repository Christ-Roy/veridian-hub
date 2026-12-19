import { randomUUID } from 'node:crypto';
// Auth.js v5 — config complète (Node runtime).
// Inclut l'adapter Prisma + le CredentialsProvider legacy (email/password).
//
// NE PAS importer ce fichier depuis le middleware edge — utiliser auth.config.ts
// à la place.

import NextAuth, { CredentialsSignin } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { PrismaAdapter } from '@auth/prisma-adapter';
import { adaptateurSansJetons } from '@/lib/auth/jetons-comptes';
import { z } from 'zod';

import { prisma } from '@/lib/prisma';
import { issueAndSendMfaCode } from '@/lib/mfa';
import { authConfig } from './auth.config';
import { applyProviderEmailProof, providerProvesEmail } from '@/lib/auth/email-proof-provider';
import { isSessionRevoked, revoquerSession } from '@/lib/auth/session-revocation';
import { createSignInCallback } from '@/lib/auth/sign-in-callback';
import { createCreateUserEvent } from '@/lib/auth/create-user-event';
import { buildMockOauthProvider } from '@/lib/auth/mock-oauth-provider';
import { buildGoogleOneTapProvider } from '@/lib/auth/google-one-tap-provider';
import { horsDeSaBorne } from '@/lib/federation/borne';
import { federationExpiree, glisser, joursValables, preuvesVivantes } from '@/lib/federation/duree';
import { consommerTicket, FOURNISSEUR_FEDERATION } from '@/lib/federation/ticket';
import { createOauthEventLogger } from '@/lib/auth/oauth-event-log';
import { empruntRetire, impersonationExpiree } from '@/lib/auth/emprunt-bornes';
import { normaliserEmail } from '@/lib/auth/email-normalize';
import { verifierMotDePasse } from '@/lib/auth/plafond-compte';
import { verifierCodeConnexion, verifsConnexionParIp } from '@/lib/auth/connexion-code';
import { ipClient } from '@/lib/auth/ip-client';
import { hubSessionId, trackGoal } from '@/lib/analytics/track-event';

/** Refus d'une connexion par code, avec son motif (le formulaire le lit). */
class CodeRefuse extends CredentialsSignin {
  constructor(motif: string) {
    super();
    this.code = motif;
  }
}

/** Un compte né d'un code : même mesure que l'inscription par mot de passe. */
async function alCreationParCode(u: { id: string; email: string; name: string | null }): Promise<void> {
  void trackGoal({ userEmail: u.email, goal: 'signup', sessionId: hubSessionId(u.id), properties: { provider: 'code' } });
}

/** Trop d'échecs récents sur ce compte : le formulaire reçoit `code=rate_limited`, jamais « mot de passe faux ». */
class CompteRalenti extends CredentialsSignin {
  code = 'rate_limited';
}

const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

// Mock OAuth provider — fabriqué hors du tableau pour pouvoir filtrer null
// proprement (Auth.js v5 typage Provider n'accepte pas null inline). Renvoie
// null en prod, un provider Credentials en staging/test/dev avec le flag.
const mockOauthProvider = buildMockOauthProvider({ prisma });

// Provider Google One Tap — valide le id_token GSI renvoyé par la popup
// One Tap puis déroule le flow Auth.js normal (callback signIn → hook MFA,
// audit, session). Renvoie null en staging (Tailscale-only, pas d'origin
// déclaré chez Google) ou si GOOGLE_OAUTH_CLIENT_ID est absent.
// Cf. lib/auth/google-one-tap-provider.ts.
const googleOneTapProvider = buildGoogleOneTapProvider({ prisma });

// Logger d'audit OAuth (table hub_app.oauth_signin_events). Best-effort —
// n'altère jamais le flow OAuth. Câblé sur l'event `signIn` (succès) et
// l'override `logger.error` (échec). Cf. lib/auth/oauth-event-log.ts.
const oauthEventLogger = createOauthEventLogger({ prisma });

// Providers OAuth réels — sert à distinguer un event `signIn` OAuth d'un
// login Credentials (qu'on ne trace PAS dans oauth_signin_events).
// `google-one-tap` est un provider Credentials techniquement, mais c'est un
// vrai sign-in Google (id_token GSI validé) — on le trace comme tel.
const OAUTH_PROVIDER_IDS = new Set([
  'google',
  'microsoft-entra-id',
  'mock-oauth',
  'google-one-tap',
]);

// Codes d'erreur Auth.js qui signalent un échec de flow OAuth (à tracer).
// `Configuration` et `OAuthCallbackError` sont déjà tagués critical par le
// logger ci-dessous. `OAuthSignInError` / `OAuthAccountNotLinked` couvrent
// les échecs côté flow (provider injoignable, link refusé).
const OAUTH_FAILURE_ERROR_NAMES = new Set([
  'Configuration',
  'OAuthCallbackError',
  'OAuthSignInError',
  'OAuthAccountNotLinked',
  'AccessDenied',
]);

export const { auth, handlers, signIn, signOut, unstable_update } = NextAuth({
  ...authConfig,
  // VER-290 : une connexion Google/Microsoft ne laisse aucun jeton du fournisseur en base (le Hub n'en a pas l'usage).
  adapter: adaptateurSansJetons(PrismaAdapter(prisma)),
  // Logger structuré (JSON sur stderr) pour les erreurs Auth.js.
  // Cible prioritaire : `Configuration` (provider mal câblé côté serveur) et
  // `OAuthCallbackError` (provider en panne ou réponse invalide) — ces 2 codes
  // signalent un incident infrastructure et doivent ressortir dans Grafana
  // Loki via le pipeline stderr. Les autres warnings restent en JSON pour
  // grep/structured queries. Le ticket monitoring OAuth (rate-limiting +
  // alerting Telegram) câblera l'alerting sur `[auth-error][critical]`.
  logger: {
    error(error) {
      const name = error?.name ?? 'UnknownAuthError';
      const message = error?.message ?? String(error);
      const critical = name === 'Configuration' || name === 'OAuthCallbackError';
      const tag = critical ? '[auth-error][critical]' : '[auth-error]';
      console.error(
        JSON.stringify({
          tag,
          level: 'error',
          name,
          message,
          cause: error?.cause ? String(error.cause) : undefined,
          stack: error?.stack,
          ts: new Date().toISOString(),
        })
      );

      // Audit : si l'erreur signale un échec de flow OAuth, on append une row
      // 'failure' dans oauth_signin_events. Best-effort — l'écriture swallow
      // ses propres erreurs. Pas d'IP/UA ici : le logger Auth.js ne reçoit
      // pas la request, seul le nom du code d'erreur est exploitable.
      if (OAUTH_FAILURE_ERROR_NAMES.has(name)) {
        void oauthEventLogger.recordOauthFailure({ errorCode: name });
      }
    },
    warn(code) {
      console.warn(JSON.stringify({ tag: '[auth-warn]', level: 'warn', code, ts: new Date().toISOString() }));
    },
    debug(message, metadata) {
      if (process.env.AUTH_DEBUG === 'true') {
        console.debug(JSON.stringify({ tag: '[auth-debug]', level: 'debug', message, metadata, ts: new Date().toISOString() }));
      }
    },
  },
  providers: [
    ...authConfig.providers,
    // Mock OAuth provider — actif uniquement quand OAUTH_TEST_PROVIDER=true
    // ET (DEPLOY_ENV=staging OU NODE_ENV=test/development). En prod, le
    // provider est `null` et exclu du tableau par le `.filter()` ci-dessous.
    // Cf. lib/auth/mock-oauth-provider.ts pour les 3 garde-fous.
    ...(mockOauthProvider ? [mockOauthProvider] : []),
    // Provider Google One Tap — null en staging (privatisation Tailscale)
    // ou si le client_id OAuth Google n'est pas configuré.
    ...(googleOneTapProvider ? [googleOneTapProvider] : []),
    // Retour du fournisseur d'une organisation (lib/federation) : rend la personne que le ticket désigne, une fois. La suite (2FA, session) est la même.
    Credentials({
      id: FOURNISSEUR_FEDERATION,
      name: 'Organisation',
      credentials: { ticket: {} },
      async authorize(credentials) {
        const t = await consommerTicket(prisma, credentials?.ticket);
        const u = t ? await prisma.user.findUnique({ where: { id: t.userId }, select: { id: true, email: true, name: true, image: true } }) : null;
        const i = t ? await prisma.tenantIdp.findUnique({ where: { tenantId: t.tenantId }, select: { sessionJours: true } }) : null;
        return t && u ? { ...u, federeOrg: t.tenantId, federeJours: joursValables(i?.sessionJours) ?? undefined } : null;
      },
    }),
    Credentials({
      name: 'Email',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials, request) {
        // D6 : même forme que la base (minuscules, sans espaces) : « Robert@X.com » se connecte.
        const parsed = credentialsSchema.safeParse({
          ...credentials,
          email:
            typeof credentials?.email === 'string' ? normaliserEmail(credentials.email) : credentials?.email,
        });
        if (!parsed.success) {
          return null;
        }

        const { email, password } = parsed.data;
        const user = await prisma.user.findUnique({
          where: { email },
          include: { accounts: true },
        });

        // Mot de passe : hash bcrypt dans access_token du compte « credentials » (pas un vrai jeton OAuth). Un compte
        // absent est compté et refusé pareil : la réponse ne dit pas s'il existe.
        type AccountLike = NonNullable<typeof user>['accounts'][number];
        const credsAccount = user?.accounts.find((a: AccountLike) => a.provider === 'credentials');
        const verdict = await verifierMotDePasse({
          email,
          password,
          headers: request.headers,
          lireHash: async () => credsAccount?.access_token ?? null,
          // CASA 1.1.3 : un ancien hachage (bcrypt) est réécrit au format courant à la connexion réussie.
          reecrire: async (nouveau) => {
            if (!user) return;
            await prisma.account.updateMany({
              where: { userId: user.id, provider: 'credentials' },
              data: { access_token: nouveau },
            });
          },
        });
        if (verdict.etat === 'ralenti') throw new CompteRalenti();
        if (!user || verdict.etat !== 'ok') {
          return null;
        }

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
        };
      },
    }),
    // Connexion par code reçu par mail (lib/auth/connexion-code.ts). Le code prouve l'adresse ; un compte protégé par la 2FA est refusé ici.
    Credentials({
      id: 'code',
      name: 'Code par mail',
      credentials: { email: {}, code: {} },
      async authorize(credentials, request) {
        if (!(await verifsConnexionParIp.enforce(ipClient(request.headers))).ok) throw new CodeRefuse('rate_limited');
        const v = await verifierCodeConnexion(prisma, String(credentials?.email ?? ''), String(credentials?.code ?? ''), { alCreation: alCreationParCode });
        if (v.etat === 'ok') return v.user;
        if (v.etat === 'mfa') throw new CodeRefuse('mfa_requise');
        if (v.etat === 'secondaire') throw new CodeRefuse('adresse_secondaire');
        return null;
      },
    }),
  ],
  callbacks: {
    ...authConfig.callbacks,
    // Callback signIn extrait dans lib/auth/sign-in-callback.ts pour le tester
    // unitairement. Gère MFA + retour boolean/string (path) selon spec Auth.js v5.
    signIn: createSignInCallback({ prisma, issueAndSendMfaCode, applyProviderEmailProof }),
    async jwt({ token, user, account, trigger, session }) {
      if (user) {
        if (account?.provider === FOURNISSEUR_FEDERATION) {
          token.federe = true;
          token.federeOrg = user.federeOrg;
          token.federeJours = user.federeJours;
          token.federeVu = Math.floor(Date.now() / 1000);
        }
        token.uid = user.id;
        token.authAt = Math.floor(Date.now() / 1000);
        // Identifiant de CETTE session : la déconnexion le révoque, toutes les copies du cookie tombent (lib/auth/session-revocation.ts).
        token.sid = randomUUID();
        return token;
      }
      // Impersonation : une heure après son début réel, quoi que dise la durée re-signée (D5).
      if (impersonationExpiree(token) || empruntRetire(token)) return null;
      // Session ouverte par le fournisseur d'une organisation : 24 h, ou la durée qu'elle a réglée (lib/federation/duree.ts).
      if (federationExpiree(token)) return null;
      // Et seulement tant que la personne n'appartient qu'à cette organisation.
      if (await horsDeSaBorne(prisma, token)) return null;
      // Session d'un an : la révocation doit se lire ici, à chaque lecture de session, sinon un
      // jeton volé ou un compte supprimé resterait valable jusqu'à son expiration.
      if (typeof token.uid === 'string' && (await isSessionRevoked(prisma, token))) {
        return null;
      }
      // Passée par le fournisseur d'une organisation (lib/federation/prouver.ts). Le navigateur peut écrire ici ce qu'il veut : seul un ticket du Hub, émis pour
      // cette personne et usé une fois, vaut. Jamais une session d'emprunt ni fédérée.
      if (trigger === 'update' && token.impersonated !== true && token.federe !== true) {
        const t = await consommerTicket(prisma, (session as { preuve?: unknown } | null)?.preuve).catch(() => null);
        const i = t && t.userId === token.uid ? await prisma.tenantIdp.findUnique({ where: { tenantId: t.tenantId }, select: { id: true, actif: true, sessionJours: true } }) : null;
        if (t && i?.actif) {
          const s = Math.floor(Date.now() / 1000);
          token.preuves = preuvesVivantes({ ...(token.preuves ?? {}), [t.tenantId]: { le: s, vu: s, i: i.id, j: joursValables(i.sessionJours) ?? undefined } });
        }
      }
      // Les claims `impersonated` / `impersonatedBy` sont posés directement
      // dans le JWT par /api/auth/impersonate-callback (encode @auth/core).
      // Ils ne transitent jamais par l'objet `user` — on les laisse vivre
      // tels quels dans le token : ce `return token` les préserve au refresh.
      return glisser(token);
    },
    async session({ session, token }) {
      if (token?.uid && session.user) {
        session.user.id = token.uid as string;
      }
      if (typeof token?.authAt === 'number' && session.user) {
        session.user.authAt = token.authAt;
      }
      if (typeof token?.mfaAt === 'number' && session.user) {
        session.user.mfaAt = token.mfaAt;
      }
      if (token?.federe === true && session.user) {
        session.user.federe = true;
        session.user.federeOrg = typeof token.federeOrg === 'string' ? token.federeOrg : undefined;
      }
      if (session.user && token?.impersonated !== true) session.user.preuves = preuvesVivantes(token?.preuves);
      // Expose le marqueur d'impersonation côté session pour que les Server
      // Components / routes admin puissent (a) afficher une bannière et
      // (b) refuser la ré-impersonation via isImpersonatedSession().
      if (token?.impersonated === true && session.user) {
        session.user.impersonated = true;
        session.user.impersonatedBy =
          typeof token.impersonatedBy === 'string' ? token.impersonatedBy : null;
        session.user.empruntId = typeof token.empruntId === 'string' ? token.empruntId : null;
      }
      return session;
    },
  },
  events: {
    // « Se déconnecter » au Hub : la session est révoquée côté serveur, pas seulement effacée de ce navigateur. Un cookie copié
    // ailleurs ne vaut plus rien (12/12, faille mesurée par Analytics). Un échec se journalise, la déconnexion se finit.
    async signOut(message) {
      const token = 'token' in message ? message.token : null;
      if (token) await revoquerSession(prisma, token).catch((err) => console.error('[session-revocation] déconnexion', err));
    },
    // Patch les users fraîchement créés par le PrismaAdapter (= signup OAuth
    // Google / Microsoft) avec un `supabaseUserId` UUID v4. Sans ça, le flow
    // OAuth crée des users orphelins → Dashboard Layout en panne (cf.
    // régression 2026-05-21 : tramtechservices@gmail.com + augustindemaret).
    // Le flow Credentials génère déjà l'UUID lui-même dans signup/route.ts.
    createUser: createCreateUserEvent({ prisma }),

    // Audit : trace les logins OAuth réussis dans oauth_signin_events.
    // L'event `signIn` Auth.js v5 n'est appelé QUE sur succès — les échecs
    // passent par l'override `logger.error` ci-dessus. On filtre sur le
    // provider : un login Credentials ne doit PAS polluer la table OAuth.
    // Best-effort — `recordOauthSuccess` swallow ses propres erreurs.
    async signIn({ user, account, profile, isNewUser }) {
      // Premier login OAuth : le user vient d'être créé par l'adapter, avec
      // `emailVerified` à null. Le callback `signIn` ne l'a pas encore vu.
      // Le fournisseur courant garde sa propre ligne `account` : elle vient d'être créée.
      if (isNewUser && user?.id && providerProvesEmail(account, profile, user.email)) {
        await applyProviderEmailProof(prisma, user.id, account?.provider, {
          providerAccountId: account?.providerAccountId ?? null,
          sessions: 'si_retrait',
        });
      }
      const providerId = account?.provider;
      if (providerId && OAUTH_PROVIDER_IDS.has(providerId)) {
        void oauthEventLogger.recordOauthSuccess({
          provider: providerId,
          email: user?.email ?? null,
        });
      }
    },
  },
});
