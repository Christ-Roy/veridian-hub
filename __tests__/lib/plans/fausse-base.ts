/** Base en mémoire pour les épreuves de provision (VER-279) : tenants, metadata fusionnée, tenant_apps. */
type Tenant = { id: string; userId: string; slug: string; metadata: Record<string, unknown>; notifuseWorkspaceSlug: string | null; prospectionProvisionedAt: Date | null; notifusePlan?: string | null; prospectionPlan?: string | null; deletedAt?: Date | null };
type Ligne = { userId: string; appKey: string; enabled: boolean };

export function fausseBase(init: { tenants?: Tenant[]; lignes?: Ligne[] } = {}) {
  const tenants: Tenant[] = init.tenants ?? [];
  const lignes: Ligne[] = init.lignes ?? [];
  return {
    tenants,
    lignes,
    tenant: {
      findFirst: async ({ where }: { where: { userId?: string; id?: string } }) =>
        tenants.find((t) => (where.userId ? t.userId === where.userId : t.id === where.id) && !t.deletedAt) ?? null,
      findUnique: async ({ where }: { where: { id?: string; slug?: string } }) => tenants.find((t) => (where.id ? t.id === where.id : t.slug === where.slug)) ?? null,
      create: async ({ data }: { data: Partial<Tenant> & { userId: string; slug: string } }) => {
        const t: Tenant = { id: `t-${tenants.length + 1}`, metadata: {}, notifuseWorkspaceSlug: null, prospectionProvisionedAt: null, ...data } as Tenant;
        tenants.push(t);
        return { id: t.id };
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Tenant> }) => {
        const t = tenants.find((x) => x.id === where.id)!;
        Object.assign(t, data);
        return { id: t.id };
      },
    },
    // fusionnerMetadata : `metadata || patch`, valeurs [patch JSON, tenantId].
    $executeRaw: async (sql: { values: unknown[] }) => {
      const t = tenants.find((x) => x.id === sql.values[1]);
      if (!t) return 0;
      t.metadata = { ...t.metadata, ...JSON.parse(String(sql.values[0])) };
      return 1;
    },
    tenantApp: {
      findMany: async ({ where }: { where: { userId: string; appKey?: { in: string[] } } }) =>
        lignes.filter((l) => l.userId === where.userId && (!where.appKey || where.appKey.in.includes(l.appKey))),
      upsert: async ({ create, update, where }: { where: { userId_appKey: { userId: string; appKey: string } }; create: Ligne; update: Partial<Ligne> }) => {
        const l = lignes.find((x) => x.userId === where.userId_appKey.userId && x.appKey === where.userId_appKey.appKey);
        if (l) Object.assign(l, update);
        else lignes.push({ userId: create.userId, appKey: create.appKey, enabled: create.enabled });
        return {};
      },
    },
    tenantTrial: { findMany: async () => [] },
    subscription: { findMany: async () => [] },
  };
}

