// Reset password flow — MVP migration Auth.js v5.
//
// Cette route gère 2 cas :
// 1. POST avec { email } → génère un VerificationToken Prisma (TTL 1h),
//    envoie un mail Brevo avec lien `/auth/reset?token=...`
// 2. POST avec { token, password } → consomme le token, met à jour le hash
//    bcrypt dans Account.access_token (provider='credentials')
//
// Décision technique (LOT A migration) : flow MVP, pas de page custom pour la
// demande — le formulaire `/components/ui/AuthForms/ForgotPassword` postera
// ici. La page `/auth/reset` (qui consomme le token) est créée à part.
//
// Volontairement neutre sur les erreurs côté "demande de reset" : on ne
// révèle pas si l'email existe (anti-énumération).
//
// Rate-limit (2026-07-28) : la route était la seule route d'auth publique du
// Hub sans plafond, alors que chaque appel « demande » déclenche un envoi
// Brevo. Deux risques réels : mail-bombing d'un client visé, et cramage du
// quota transactionnel Brevo. Trois limiters, cf. commentaires ci-dessous.

import { revokeAllSessions } from '@/lib/auth/session-revocation';
import { retirerLiensNonProuves } from '@/lib/auth/email-proof-provider';
import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomBytes } from 'crypto';
import { hacherMotDePasse } from '@/lib/auth/mot-de-passe-hash';
import { z } from 'zod';

import { prisma } from '@/lib/prisma';
import { sendMail } from '@/lib/email/send';
import { getURL } from '@/utils/helpers';
import { PASSWORD_MAX, PASSWORD_MIN } from '@/lib/auth/password-policy';
import { poserAppareil } from '@/lib/auth/plafond-compte';
import { extractClientIp } from '@/lib/auth/rate-limit';
import {
  resetRequestIpLimiter,
  resetRequestEmailLimiter,
  resetConsumeLimiter,
} from '@/lib/auth/reset-password-rate-limit';

const requestSchema = z.object({
  email: z.string().email(),
});

const consumeSchema = z.object({
  token: z.string().min(16),
  // max(72) : bcrypt tronque silencieusement à 72 bytes — au-delà n'apporte
  // rien et ouvre un DoS CPU (hash d'un payload XXL). Même borne que signup.
  password: z.string().min(PASSWORD_MIN).max(PASSWORD_MAX),
});

const RESET_TTL_MS = 60 * 60 * 1000; // 1h

function tooManyResponse(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    {
      error: 'Trop de tentatives. Patientez avant de réessayer.',
      code: 'rate_limited',
    },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } }
  );
}

function logRateLimit(tag: string, key: string, retryAfterSeconds: number) {
  console.warn(
    JSON.stringify({
      tag,
      level: 'warn',
      key,
      retry_after_s: retryAfterSeconds,
      ts: new Date().toISOString(),
    })
  );
}

export async function POST(request: NextRequest) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const ip = extractClientIp(request.headers);

  // Cas 2 : consommation token
  const consume = consumeSchema.safeParse(payload);
  if (consume.success) {
    const rate = (await resetConsumeLimiter.enforceWithBypass(ip, request.headers));
    if (!rate.ok) {
      logRateLimit('[reset-password-consume-ratelimit]', ip, rate.retryAfterSeconds);
      return tooManyResponse(rate.retryAfterSeconds);
    }
    return handleConsume(consume.data);
  }

  // Cas 1 : demande de reset
  const req = requestSchema.safeParse(payload);
  if (req.success) {
    const email = req.data.email.toLowerCase().trim();

    // IP d'abord (frein anti-flood générique), puis email visé (anti
    // mail-bombing d'une cible). Les deux comptent la tentative même refusée.
    const ipRate = (await resetRequestIpLimiter.enforceWithBypass(ip, request.headers));
    if (!ipRate.ok) {
      logRateLimit('[reset-password-request-ratelimit]', ip, ipRate.retryAfterSeconds);
      return tooManyResponse(ipRate.retryAfterSeconds);
    }

    const emailRate = (await resetRequestEmailLimiter.enforceWithBypass(email, request.headers));
    if (!emailRate.ok) {
      logRateLimit('[reset-password-request-ratelimit]', email, emailRate.retryAfterSeconds);
      return tooManyResponse(emailRate.retryAfterSeconds);
    }

    return handleRequest(email);
  }

  return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
}

async function handleRequest(emailRaw: string): Promise<NextResponse> {
  const email = emailRaw.toLowerCase().trim();

  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true, email: true },
  });

  // Anti-énumération : on retourne 200 même si l'user n'existe pas.
  if (!user) {
    return NextResponse.json({ ok: true });
  }

  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + RESET_TTL_MS);

  // VerificationToken n'a pas d'unique sur identifier seul → on nettoie d'abord
  // les anciens tokens du même user pour éviter d'en accumuler.
  await prisma.verificationToken.deleteMany({
    where: { identifier: user.email },
  });

  // D11 : seul le hash du jeton est stocké ; le jeton clair ne part que dans le lien.
  await prisma.verificationToken.create({
    data: {
      identifier: user.email,
      token: hashResetToken(token),
      expires,
    },
  });

  const resetUrl = `${getURL()}/auth/reset?token=${encodeURIComponent(token)}`;

  // Envoi NON awaité, volontairement.
  //
  // L'anti-énumération annoncée en tête de fichier était incomplète : un email
  // inexistant répondait 200 en quelques ms, un email existant attendait l'appel
  // HTTP Brevo (~centaines de ms). Cet écart, mesurable au chrono, révélait
  // l'existence du compte aussi sûrement qu'un message d'erreur explicite.
  // En détachant l'envoi, les deux branches répondent au même coût (un lookup
  // + les écritures token). Le Hub tourne en process Node long (pas de
  // fonction serverless coupée après la réponse) → la promesse va au bout.
  void sendMail({
    to: user.email,
    subject: 'Veridian — Réinitialisation du mot de passe',
    html: `
        <p>Bonjour,</p>
        <p>Une demande de réinitialisation de mot de passe a été effectuée pour votre compte Veridian.</p>
        <p><a href="${resetUrl}">Cliquez ici pour définir un nouveau mot de passe</a></p>
        <p>Ce lien est valable 1 heure. Si vous n'êtes pas à l'origine de cette demande, ignorez ce mail.</p>
        <p>— L'équipe Veridian</p>
      `,
    text: `Réinitialisez votre mot de passe Veridian : ${resetUrl}\n\nValable 1 heure.`,
  }).catch((err) => {
    // Catch obligatoire : sans lui, un échec Brevo devient une unhandled
    // rejection qui peut tuer le process Node.
    console.error('[reset_password] Failed to send mail:', err);
  });

  return NextResponse.json({ ok: true });
}

/** Empreinte stockée du jeton de reset (D11). */
function hashResetToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

async function handleConsume(data: { token: string; password: string }): Promise<NextResponse> {
  const tokenHash = hashResetToken(data.token);
  const record = await prisma.verificationToken.findUnique({
    where: { token: tokenHash },
  });

  if (!record) {
    return NextResponse.json({ error: 'Invalid or expired token' }, { status: 400 });
  }

  if (record.expires < new Date()) {
    await prisma.verificationToken.delete({ where: { token: tokenHash } }).catch(() => {});
    return NextResponse.json({ error: 'Token expired' }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { email: record.identifier },
    include: { accounts: true },
  });

  if (!user) {
    return NextResponse.json({ error: 'User not found' }, { status: 404 });
  }

  // D11 : usage unique atomique. La suppression passe AVANT toute écriture : deux
  // consommations simultanées ne peuvent plus passer toutes les deux.
  const { count } = await prisma.verificationToken.deleteMany({
    where: { token: tokenHash, identifier: record.identifier },
  });
  if (count !== 1) {
    return NextResponse.json({ error: 'Invalid or expired token' }, { status: 400 });
  }

  const passwordHash = await hacherMotDePasse(data.password);

  // Trouver (ou créer) le compte credentials et update le hash.
  type AccountLike = typeof user.accounts[number];
  const credsAccount = user.accounts.find(
    (a: AccountLike) => a.provider === 'credentials'
  );

  if (credsAccount) {
    await prisma.account.update({
      where: { id: credsAccount.id },
      data: { access_token: passwordHash },
    });
  } else {
    // User Google-only qui veut ajouter un mot de passe : on crée le compte
    // credentials avec le hash.
    await prisma.account.create({
      data: {
        userId: user.id,
        type: 'credentials',
        provider: 'credentials',
        providerAccountId: user.email,
        access_token: passwordHash,
      },
    });
  }

  // Le lien de reset est parti à cette adresse : c'est une preuve. Le mot de passe vient d'être
  // remplacé, donc toutes les sessions ouvertes tombent, ici et dans les apps.
  // D1 : une adresse prouvée ici retire les liaisons OAuth posées avant la preuve.
  if (!user.emailVerified) {
    await prisma.user.update({ where: { id: user.id }, data: { emailVerified: new Date() } });
    await retirerLiensNonProuves(prisma, user.id);
  }
  // D9 : les apps qui n'ont pas confirmé la coupure sont nommées.
  const { appsEnEchec } = await revokeAllSessions(prisma, user);

  // Token consommé : supprimé plus haut, avant l'écriture du mot de passe (D11).
  // Sortie de secours d'un compte sous attaque : ce navigateur a prouvé la boîte, il a son couloir.
  const res = NextResponse.json({ ok: true, apps_failed: appsEnEchec });
  poserAppareil(res, user.email);
  return res;
}
