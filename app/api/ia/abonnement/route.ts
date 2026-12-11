/**
 * « Mon IA », moteur `claude-code-abonnement` : brancher son abonnement Claude (docs/MON-IA.md).
 * Le client se connecte lui-même chez Anthropic : le Hub ne fait que relayer l'adresse de connexion et le code
 * qu'Anthropic lui affiche, tapé tel quel dans le binaire de l'atelier. Aucun jeton ne passe par le Hub.
 * L'atelier de l'espace naît du clic « Connecter Claude » (`/api/ia/atelier/connecter`, VER-278) ; sans atelier vivant : 403.
 */
import { NextResponse, type NextRequest } from 'next/server';

import { writeAuditLog } from '@/lib/admin/audit-log';
import { appelerAtelier, atelierOuvertPourTenant, FOURNISSEUR_ABONNEMENT, MOTEUR_ABONNEMENT } from '@/lib/ia/atelier';
import { espaceAtelier } from '@/lib/ia/atelier-espace';
import { avecPatience, codeDe, NON_RECUE } from '@/lib/ia/atelier-patience';
import { coupeDans, oublierCacheAteliers, suffixeAtelier } from '@/lib/ia/atelier-dispatch';
import { contexteUtilisateur } from '@/lib/ia/contexte';
import { refusSiCroisee } from '@/lib/ia/requete';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Sans effet de bord : rejouées aussi sur un 502/503 pendant que l'atelier redémarre. Jamais `code` ni `approbation`. */
const REJOUABLES = new Set<string>(['debut', 'statut', 'fin']);

const ACTIONS = { debut: '/connexion/debut', code: '/connexion/code', statut: '/connexion/statut', fin: '/connexion/fin', approbation: '/approbation' } as const;

export async function POST(req: NextRequest) {
  const croisee = refusSiCroisee(req);
  if (croisee) return croisee;
  const c = await contexteUtilisateur();
  if (c instanceof NextResponse) return c;
  const corps = (await req.json().catch(() => null)) as { action?: string; code?: unknown; id?: unknown; ok?: unknown; tenant_id?: unknown } | null;
  // La connexion vit dans l'atelier de l'espace (un atelier par tenant, décision A), dont l'utilisateur est membre.
  const espace = await espaceAtelier(c, corps?.tenant_id);
  if (espace instanceof NextResponse) return espace;
  const tenantId = espace.tenantId;
  const action = corps?.action as keyof typeof ACTIONS | undefined;
  if (!action || !(action in ACTIONS)) return NextResponse.json({ error: 'requete_invalide' }, { status: 400 });
  if (!(await atelierOuvertPourTenant(prisma as never, tenantId))) {
    // Pas (ou plus) d'atelier né pour l'espace, sans coupure d'un admin : « Débrancher et fermer » puis « Connecter Claude » aussitôt
    // (Robert, 30/11). L'écran le fait renaître (409 atelier_a_renaitre) ; une coupure reste un refus définitif.
    const meta = (await prisma.tenant.findUnique({ where: { id: tenantId }, select: { metadata: true } }).catch(() => null))?.metadata;
    if ((action === 'debut' || action === 'statut') && !coupeDans(meta)) return NextResponse.json({ error: 'atelier_a_renaitre' }, { status: 409 });
    return NextResponse.json({ error: 'abonnement_ferme' }, { status: 403 });
  }

  const charge: Record<string, unknown> = { hubUserId: c.hubUserId };
  if (action === 'code') charge.code = corps?.code;
  if (action === 'approbation') Object.assign(charge, { id: corps?.id, ok: corps?.ok === true });

  // Un échec réseau vers l'atelier se dit : quelle copie du Hub, quel atelier, quelle cause (30/11 : 1 naissance sur 3 sans
  // aucune connexion reçue par l'atelier, et rien au journal du Hub pour dire pourquoi). L'atelier qui redémarre (après une
  // déconnexion) se patiente, borné (lib/ia/atelier-patience.ts) : le clic de Robert du 30/11 à 10:19:56 échouait pour 16 s.
  const t0 = Date.now();
  // Connexion refusée : l'adresse retenue est oubliée, chaque essai suivant relit le catalogue. Un atelier qui vient de se fermer
  // reste inscrit quelques secondes chez Nomad (Robert, 30/11 : « Débrancher et fermer » puis « Connecter Claude » aussitôt) ;
  // une fois désinscrit, `config` ne trouve plus d'adresse : l'écran le fait renaître (`atelier_a_renaitre`).
  const essai = () =>
    appelerAtelier(ACTIONS[action], charge, { tenantId }).catch((e: unknown) => {
      if (NON_RECUE.has(codeDe(e))) oublierCacheAteliers(suffixeAtelier(tenantId));
      throw e;
    });
  let aRenaitre = false;
  const r = await avecPatience(essai, { rejouable: REJOUABLES.has(action) })
    .then(({ r: rep, essais }) => {
      if (essais > 1) console.info(JSON.stringify({ tag: '[ia][atelier] patience', action, t8: tenantId.slice(0, 8), essais, ms: Date.now() - t0, statut: rep.status }));
      return rep;
    })
    .catch((e: unknown) => {
      if (codeDe(e) === 'atelier_non_configure') {
        aRenaitre = true;
        console.info(JSON.stringify({ tag: '[ia][atelier] a_renaitre', action, t8: tenantId.slice(0, 8), ms: Date.now() - t0 }));
        return null;
      }
      console.error(JSON.stringify({ tag: '[ia][atelier] injoignable', action, t8: tenantId.slice(0, 8), cause: String(codeDe(e)).slice(0, 120), ms: Date.now() - t0, alloc: (process.env.NOMAD_ALLOC_ID ?? '').slice(0, 8) || null }));
      return null;
    });
  if (!r && aRenaitre) return NextResponse.json({ error: 'atelier_a_renaitre' }, { status: 409 });
  // 503, jamais 502 : Cloudflare remplace un 502 de l'origine par sa propre page, et l'écran perdait le code (Robert, 30/11).
  if (!r) return NextResponse.json({ error: 'atelier_injoignable' }, { status: 503 });
  const j = (await r.json().catch(() => ({}))) as { connecte?: boolean; email?: string | null; abonnement?: string | null; url?: string; error?: string };

  // Le branchement n'existe au Hub que si le binaire dit le client connecté ; jamais de jeton ici.
  if ((action === 'code' || action === 'statut') && r.ok && j.connecte) {
    await prisma.iaBranchement.upsert({
      where: { hubUserId_fournisseur: { hubUserId: c.hubUserId, fournisseur: FOURNISSEUR_ABONNEMENT } },
      create: { hubUserId: c.hubUserId, fournisseur: FOURNISSEUR_ABONNEMENT, moteur: MOTEUR_ABONNEMENT, modele: j.abonnement ?? 'abonnement', cleScellee: '', cleEmpreinte: '', cleFin: '' },
      update: { modele: j.abonnement ?? 'abonnement' },
    });
    if (action === 'code') {
      await writeAuditLog(prisma, { action: 'ia.branchement', actor: c.email, targetType: 'ia_branchement', targetId: c.hubUserId, payload: { moteur: MOTEUR_ABONNEMENT } });
    }
  }
  if (action === 'fin' && r.ok) {
    await prisma.iaBranchement.deleteMany({ where: { hubUserId: c.hubUserId, fournisseur: FOURNISSEUR_ABONNEMENT } });
    await writeAuditLog(prisma, { action: 'ia.revocation', actor: c.email, targetType: 'ia_branchement', targetId: c.hubUserId, payload: { moteur: MOTEUR_ABONNEMENT } });
  }
  return NextResponse.json(j, { status: r.status });
}
