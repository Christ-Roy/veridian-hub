// POST /api/auth/mfa/prouver/envoyer : envoie un code par mail pour prouver la MFA dans la session en cours (VER-298, 3.3.1).
// Pour un compte déjà doté de la MFA, connecté autrement (Google, fournisseur d'organisation) ou sans preuve récente.

import { NextResponse } from 'next/server';

import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { issueAndSendMfaCode, MfaRateLimitError } from '@/lib/mfa';
import { refusPreuveMfa } from '@/lib/auth/mfa-preuve';

export const dynamic = 'force-dynamic';

export async function POST() {
  const session = await auth();
  const uid = session?.user?.id;
  if (!uid) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  const refus = refusPreuveMfa(session);
  if (refus) return refus;

  const user = await prisma.user.findUnique({ where: { id: uid }, select: { id: true, email: true, mfaEnabled: true } });
  if (!user) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  if (!user.mfaEnabled) {
    return NextResponse.json({ ok: false, error: 'mfa_non_activee', message: 'Activez d\'abord la validation par code dans vos réglages de sécurité.' }, { status: 400 });
  }

  try {
    await issueAndSendMfaCode({ id: user.id, email: user.email });
  } catch (err) {
    if (err instanceof MfaRateLimitError) {
      return NextResponse.json({ ok: false, error: 'rate_limited' }, { status: 429 });
    }
    console.error('[mfa/prouver] envoi du code impossible', err);
    return NextResponse.json({ ok: false, error: 'send_failed' }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
