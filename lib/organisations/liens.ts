/**
 * Les outils d'une organisation hors Veridian : son ERP, son tableau de bord Stripe, son webmail, son drive (Robert, 10/12 : « que le Hub devienne
 * le hub du client »). Un lien, pas une app branchée : le Hub ne s'y connecte pas et n'y garde rien. La connexion unique vient du fournisseur de
 * l'organisation (Infomaniak pour ASD) : une session ouverte chez lui ouvre aussi l'outil qui s'y fie.
 *
 * Réglés en bloc (la liste entière remplace l'ancienne), par l'opérateur (`hub org liens`). Vus par les membres de l'organisation : `tous`, ou
 * `admins` (propriétaire et administrateurs seulement). Adresse https, sans identifiants : un lien ne porte jamais de secret.
 */
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';

import { writeAuditLog } from '@/lib/admin/audit-log';

import { iconeDuSite } from './favicon';
import { marqueDe } from './marques';

export const ICONES = ['stripe', 'erp', 'mail', 'drive', 'agenda', 'site', 'autre'] as const;
export type IconeLien = (typeof ICONES)[number];
export const LIENS_MAX = 20;

const sansControle = (v: string) => !/[\u0000-\u001f\u007f]/.test(v);

/** https seulement, sans identifiants dans l'adresse. */
export function urlSure(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && !u.username && !u.password && u.hostname.includes('.');
  } catch {
    return false;
  }
}

export const Lien = z.strictObject({
  nom: z.string().trim().min(1).max(60).refine(sansControle),
  url: z.string().trim().max(2048).refine(urlSure, 'url_refusee'),
  description: z.string().trim().max(160).refine(sansControle).nullish(),
  icone: z.enum(ICONES).default('autre'),
  acces: z.enum(['tous', 'admins']).default('tous'),
});
export const Liens = z.array(Lien).max(LIENS_MAX);
export type LienEntree = z.input<typeof Lien>;

export type LienVu = { id: string; nom: string; url: string; description: string | null; icone: IconeLien; acces: 'tous' | 'admins'; imageUrl: string | null };
export type OutilsDUneOrganisation = { tenantId: string; nom: string; liens: LienVu[] };

type Db = Pick<PrismaClient, 'organisationLien' | 'tenant' | 'tenantMember' | 'organisation' | '$transaction' | 'auditLog'>;

const vu = (l: { id: string; nom: string; url: string; description: string | null; icone: string; acces: string; imageUrl: string | null }): LienVu => ({
  id: l.id,
  nom: l.nom,
  url: l.url,
  description: l.description,
  icone: (ICONES as readonly string[]).includes(l.icone) ? (l.icone as IconeLien) : 'autre',
  acces: l.acces === 'admins' ? 'admins' : 'tous',
  imageUrl: l.imageUrl,
});

export async function lireLiens(db: Pick<PrismaClient, 'organisationLien'>, tenantId: string): Promise<LienVu[]> {
  const l = await db.organisationLien.findMany({ where: { tenantId }, orderBy: [{ ordre: 'asc' }, { poseLe: 'asc' }] });
  return l.map(vu);
}

/**
 * Remplace la liste. Relue après écriture : ce qui est rendu est ce que les membres verront. L'icône d'un outil sans marque reconnue est lue sur
 * son site à ce moment-là (une fois, bornée) : `trouverIcone` est remplaçable en test.
 */
export async function reglerLiens(
  db: Db,
  d: { tenantId: string; liens: z.infer<typeof Liens>; acteur: string },
  trouverIcone: (url: string) => Promise<string | null> = iconeDuSite,
): Promise<{ liens: LienVu[] } | { refus: 'tenant_introuvable' }> {
  const t = await db.tenant.findFirst({ where: { id: d.tenantId, deletedAt: null }, select: { id: true } });
  if (!t) return { refus: 'tenant_introuvable' };
  const images = await Promise.all(d.liens.map((l) => (marqueDe(l.url) ? null : trouverIcone(l.url).catch(() => null))));
  await db.$transaction([
    db.organisationLien.deleteMany({ where: { tenantId: d.tenantId } }),
    ...d.liens.map((l, i) =>
      db.organisationLien.create({ data: { tenantId: d.tenantId, nom: l.nom, url: l.url, description: l.description ?? null, icone: l.icone, acces: l.acces, imageUrl: images[i], ordre: i, posePar: d.acteur } }),
    ),
  ]);
  await writeAuditLog(db as unknown as PrismaClient, { action: 'organisation.liens_regles', actor: d.acteur, targetType: 'tenant', targetId: d.tenantId, payload: { liens: d.liens.map((l) => ({ nom: l.nom, hote: new URL(l.url).hostname, acces: l.acces })) } });
  return { liens: await lireLiens(db, d.tenantId) };
}

/**
 * Les outils que cette personne voit, par organisation : celles dont elle est propriétaire ou membre, non supprimées. `admins` : propriétaire
 * et administrateurs seulement. Une organisation sans lien visible n'est pas rendue.
 */
export async function outilsVisibles(db: Pick<PrismaClient, 'organisationLien' | 'tenant' | 'tenantMember' | 'organisation'>, hubUserId: string): Promise<OutilsDUneOrganisation[]> {
  const [possedes, membre] = await Promise.all([
    db.tenant.findMany({ where: { userId: hubUserId, deletedAt: null }, select: { id: true, name: true } }),
    db.tenantMember.findMany({ where: { userId: hubUserId, deletedAt: null }, select: { tenantId: true, role: true } }),
  ]);
  const role = new Map<string, 'admin' | 'membre'>();
  for (const t of possedes) role.set(t.id, 'admin');
  for (const m of membre) if (!role.has(m.tenantId)) role.set(m.tenantId, m.role === 'admin' || m.role === 'owner' ? 'admin' : 'membre');
  const ids = Array.from(role.keys());
  if (ids.length === 0) return [];
  const liens = await db.organisationLien.findMany({ where: { tenantId: { in: ids } }, orderBy: [{ ordre: 'asc' }, { poseLe: 'asc' }] });
  if (liens.length === 0) return [];
  const avecLiens = Array.from(new Set(liens.map((l) => l.tenantId)));
  const [tenants, orgs] = await Promise.all([
    db.tenant.findMany({ where: { id: { in: avecLiens }, deletedAt: null }, select: { id: true, name: true } }),
    db.organisation.findMany({ where: { tenantId: { in: avecLiens } }, select: { tenantId: true, nomAffiche: true } }),
  ]);
  return tenants.flatMap((t) => {
    const visibles = liens.filter((l) => l.tenantId === t.id && (l.acces !== 'admins' || role.get(t.id) === 'admin')).map(vu);
    const nom = orgs.find((o) => o.tenantId === t.id)?.nomAffiche || t.name || 'Votre organisation';
    return visibles.length ? [{ tenantId: t.id, nom, liens: visibles }] : [];
  });
}
