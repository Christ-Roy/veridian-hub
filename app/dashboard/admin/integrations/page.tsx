/**
 * Intégrations (provisoire, 08/12) : banc d'essai des connexions OAuth du Hub (Microsoft 365, Google Workspace, Infomaniak) sur les espaces de
 * l'administrateur. Par fournisseur : connecter, état (compte, portées accordées, expiration, dernier renouvellement), essais réels, journal de chaque
 * appel. Aucun jeton n'est lu par cette page. Cible : le CRM et Notifuse montrent eux-mêmes « Connecter », le Hub reste une passerelle invisible.
 */
import { Plug } from 'lucide-react';

import { DashboardPageHeader } from '@/components/dashboard/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { sessionAdmin } from '@/lib/admin/session-admin';
import { clientDe } from '@/lib/fournisseurs/connexion';
import { ESSAIS } from '@/lib/fournisseurs/essais';
import { FOURNISSEURS } from '@/lib/fournisseurs/registre';
import { prisma } from '@/lib/prisma';

import { Banc, type AppelVu } from './Banc';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f-]{36}$/i;
const quand = (d: Date) => d.toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Europe/Paris' });
const ACTIONS = ['integration.essai', 'fournisseur.branche', 'fournisseur.rafraichi', 'fournisseur.a_rebrancher', 'fournisseur.deconnecte'];
const LIBELLE_ACTION: Record<string, string> = {
  'integration.essai': 'Essai',
  'fournisseur.branche': 'Connecté',
  'fournisseur.rafraichi': 'Jeton renouvelé',
  'fournisseur.a_rebrancher': 'À rebrancher',
  'fournisseur.deconnecte': 'Déconnecté',
};

type Params = { espace?: string; fournisseur?: string; statut?: string };

export default async function IntegrationsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const s = await sessionAdmin();
  if (!s.ok) return null;
  const q = await searchParams;
  const espaces = await prisma.tenant.findMany({ where: { userId: s.hubUserId, deletedAt: null }, select: { id: true, name: true, slug: true }, orderBy: { createdAt: 'asc' } });
  const espace = espaces.find((e) => UUID.test(q.espace ?? '') && e.id === q.espace) ?? espaces[0];

  if (!espace) {
    return (
      <div className="space-y-6">
        <DashboardPageHeader title="Intégrations" icon={Plug} />
        <p className="text-sm text-muted-foreground">Aucun espace à votre nom : les connexions se rangent par espace.</p>
      </div>
    );
  }

  const [connexions, journal] = await Promise.all([
    prisma.fournisseurConnexion.findMany({ where: { tenantId: espace.id }, select: { fournisseur: true, compte: true, etat: true, scopes: true, expireLe: true, creeLe: true, majLe: true } }),
    prisma.auditLog.findMany({ where: { targetId: espace.id, action: { in: ACTIONS } }, orderBy: { createdAt: 'desc' }, take: 60, select: { id: true, action: true, actor: true, payload: true, createdAt: true } }),
  ]);
  const dernierRenouvellement = (f: string) => journal.find((l) => l.action === 'fournisseur.rafraichi' && (l.payload as { fournisseur?: string } | null)?.fournisseur === f)?.createdAt ?? null;

  const fournisseurs = Object.values(FOURNISSEURS).map((f) => {
    const c = connexions.find((x) => x.fournisseur === f.cle);
    const accordees = c ? c.scopes.split(' ') : [];
    const r = dernierRenouvellement(f.cle);
    return {
      cle: f.cle,
      nom: f.nom,
      configure: clientDe(f) !== null,
      usages: Object.entries(f.usages).map(([u, portees]) => ({ cle: u, accorde: portees.every((p) => accordees.includes(p)) })),
      enAttente: [...(f.enAttente ?? [])],
      essais: (ESSAIS[f.cle] ?? []).map((e) => ({ cle: e.cle, nom: e.nom, usage: e.usage })),
      connexion: c
        ? { compte: c.compte, etat: c.etat, scopes: accordees, expireLe: c.expireLe ? quand(c.expireLe) : null, expire: c.expireLe ? c.expireLe.getTime() < Date.now() : false, depuis: quand(c.creeLe), renouvele: r ? quand(r) : null }
        : null,
    };
  });

  const lignes: AppelVu[] = journal.map((l) => {
    const p = (l.payload ?? {}) as { fournisseur?: string; essai?: string; ok?: boolean; erreur?: string | null; usage?: string; appels?: { heure: string; methode: string; route: string; statut: number | null; duree_ms: number; erreur?: string }[] };
    return {
      id: l.id,
      heure: quand(l.createdAt),
      quoi: `${LIBELLE_ACTION[l.action] ?? l.action}${p.essai ? ` · ${p.essai}` : p.usage ? ` · ${p.usage}` : ''}`,
      fournisseur: p.fournisseur ?? '',
      ok: l.action === 'integration.essai' ? p.ok === true : l.action !== 'fournisseur.a_rebrancher',
      erreur: p.erreur ?? null,
      appels: (p.appels ?? []).map((a) => ({ methode: a.methode, route: a.route, statut: a.statut, duree_ms: a.duree_ms, erreur: a.erreur ?? null })),
    };
  });

  const retour = q.fournisseur && q.statut ? { fournisseur: q.fournisseur, statut: q.statut } : null;

  return (
    <div className="space-y-6">
      <DashboardPageHeader title="Intégrations" description="Banc d'essai des connexions Microsoft, Google et Infomaniak, appels réels et journal." icon={Plug} />
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Espace</CardTitle>
          <CardDescription>Les connexions se rangent par espace ; les apps (CRM, Mail) reçoivent ensuite leur jeton du Hub sans rien redemander.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {espaces.map((e) => (
            <a key={e.id} href={`?espace=${e.id}`} aria-current={e.id === espace.id ? 'page' : undefined}>
              <Badge variant={e.id === espace.id ? 'default' : 'outline'}>{e.name || e.slug}</Badge>
            </a>
          ))}
        </CardContent>
      </Card>
      <Banc tenantId={espace.id} fournisseurs={fournisseurs} journal={lignes} retour={retour} />
    </div>
  );
}
