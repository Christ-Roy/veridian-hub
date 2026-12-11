/**
 * POST /api/oidc/interne/session (docs/OIDC-FOURNISSEUR.md, contrat interne figé). Appelée par la tâche `hub-oidc` à chaque `/oidc/auth`,
 * avec l'en-tête `cookie` du navigateur tel quel et `{"client_id": "…"}`. Signée (lib/oidc/signature.ts), sinon 401 sans un mot.
 * Session lue par `auth()` du Hub : révoquée, empruntée ou d'un compte supprimé = `{"connecte": false}`.
 */
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { auth } from '@/auth';
import { prisma } from '@/lib/prisma';
import { lireSigne, panne, pasDeCache } from '@/lib/oidc/requete';
import { ouvrirEspaceALaPremiereEntree } from '@/lib/oidc/premiere-entree';
import { verdictDeSession } from '@/lib/oidc/verdict';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Corps = z.object({ client_id: z.string().min(1).max(200) }).strict();

export async function POST(request: Request) {
  const e = await lireSigne(request, Corps, 'session');
  if (!e.ok) return e.reponse;
  try {
    const session = await auth();
    const v = await verdictDeSession(prisma, session);
    // Première connexion à une app à espace (Builder) : l'espace naît ici, puis le verdict porte la nouvelle organisation.
    if ((await ouvrirEspaceALaPremiereEntree(prisma as never, e.corps.client_id, v)) === 'cree') {
      return NextResponse.json(await verdictDeSession(prisma, session), { headers: pasDeCache });
    }
    return NextResponse.json(v, { headers: pasDeCache });
  } catch (err) {
    return panne('session', err);
  }
}
