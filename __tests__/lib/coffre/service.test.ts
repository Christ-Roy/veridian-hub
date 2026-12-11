import { describe, expect, it } from 'vitest';

import { contexteGenre, ouvrir } from '@/lib/coffre/chiffre';
import { ErreurCoffre, lireClair, lireParApp, lister, poser, supprimer, tourner, type Db } from '@/lib/coffre/service';

const env = { VAULT_ENC_KEY: 'k'.repeat(43) } as NodeJS.ProcessEnv;
const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const VALEUR = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123';

type Ligne = Record<string, unknown> & { id: string; tenantId: string };

/** Base en mémoire : égalité, `notIn`, `select` honoré. Assez pour le service, rien de plus. */
function fauxDb(opts: { auditEchoue?: boolean } = {}) {
  const secrets: Ligne[] = [];
  const tenants = [
    { id: T1, deletedAt: null, status: 'active' },
    { id: T2, deletedAt: null, status: 'suspended' },
  ];
  const audits: Array<{ action: string; actor: string; payload: Record<string, unknown> }> = [];
  let seq = 0;
  const egal = (row: Record<string, unknown>, where: Record<string, unknown> = {}) =>
    Object.entries(where).every(([k, v]) => {
      if (v === undefined) return true;
      if (v && typeof v === 'object' && 'notIn' in (v as object)) return !((v as { notIn: unknown[] }).notIn).includes(row[k]);
      return row[k] === v;
    });
  const pick = <T extends Record<string, unknown>>(row: T, select?: Record<string, boolean>) =>
    select ? (Object.fromEntries(Object.keys(select).filter((k) => select[k]).map((k) => [k, row[k]])) as Partial<T>) : { ...row };
  const db = {
    secrets,
    tenants,
    audits,
    coffreSecret: {
      create: async ({ data, select }: { data: Record<string, unknown>; select?: Record<string, boolean> }) => {
        if (secrets.some((s) => s.tenantId === data.tenantId && s.nom === data.nom)) throw Object.assign(new Error('unique'), { code: 'P2002' });
        const row: Ligne = { id: `s${++seq}`, creeLe: new Date(), tourneLe: null, dernierUsage: null, ...data, tenantId: data.tenantId as string };
        secrets.push(row);
        return pick(row, select);
      },
      findMany: async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, boolean> }) => secrets.filter((s) => egal(s, where)).map((s) => pick(s, select)),
      findFirst: async ({ where, select }: { where: Record<string, unknown>; select?: Record<string, boolean> }) => {
        const r = secrets.find((s) => egal(s, where));
        return r ? pick(r, select) : null;
      },
      update: async ({ where, data, select }: { where: { id: string }; data: Record<string, unknown>; select?: Record<string, boolean> }) => {
        const r = secrets.find((s) => s.id === where.id)!;
        Object.assign(r, data);
        return pick(r, select);
      },
      deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
        const keep = secrets.filter((s) => !egal(s, where));
        const n = secrets.length - keep.length;
        secrets.splice(0, secrets.length, ...keep);
        return { count: n };
      },
    },
    tenant: { findFirst: async ({ where }: { where: Record<string, unknown> }) => tenants.find((t) => egal(t, where)) ?? null },
    auditLog: {
      create: async ({ data }: { data: { action: string; actor: string; payload: Record<string, unknown> } }) => {
        if (opts.auditEchoue) throw new Error('audit indisponible');
        audits.push(data);
        return data;
      },
    },
  };
  return db;
}

const base = { tenantId: T1, nom: 'Mistral du CRM', genre: 'cle-ia', app: 'twenty', valeur: VALEUR, auteur: 'r@veridian.site' };

describe('coffre : pose et liste', () => {
  it('la pose ne renvoie aucune valeur ni scellé, et le scellé en base n\'est pas la valeur', async () => {
    const db = fauxDb() as unknown as Db & ReturnType<typeof fauxDb>;
    const v = await poser(db, base, env);
    expect(JSON.stringify(v)).not.toContain(VALEUR);
    expect(v.fin).toBe(VALEUR.slice(-4));
    const ligne = db.secrets[0];
    expect(String(ligne.scelle)).not.toContain(VALEUR);
    expect(ouvrir(String(ligne.scelle), contexteGenre('cle-ia'), 'v2', env)).toBe(VALEUR);
  });

  it('une liste ne renvoie jamais de valeur, de scellé ni d\'empreinte', async () => {
    const db = fauxDb() as unknown as Db & ReturnType<typeof fauxDb>;
    await poser(db, base, env);
    const liste = await lister(db, T1);
    expect(liste).toHaveLength(1);
    const texte = JSON.stringify(liste);
    expect(texte).not.toContain(VALEUR);
    expect(texte).not.toContain('scelle');
    expect(texte).not.toContain('empreinte');
  });

  it('un nom déjà pris dans le même tenant est refusé (409), un nom identique ailleurs est permis', async () => {
    const db = fauxDb() as unknown as Db;
    await poser(db, base, env);
    await expect(poser(db, base, env)).rejects.toMatchObject({ raison: 'nom_pris', statut: 409 });
    await expect(poser(db, { ...base, tenantId: T2 }, env)).resolves.toBeDefined();
  });

  it('refuse un genre, une app, un nom ou une valeur hors contrat', async () => {
    const db = fauxDb() as unknown as Db;
    await expect(poser(db, { ...base, genre: 'inconnu' }, env)).rejects.toBeInstanceOf(ErreurCoffre);
    await expect(poser(db, { ...base, app: 'Mauvaise App!' }, env)).rejects.toMatchObject({ raison: 'app_invalide' });
    await expect(poser(db, { ...base, nom: 'x' }, env)).rejects.toMatchObject({ raison: 'nom_invalide' });
    await expect(poser(db, { ...base, valeur: 'avec espace ici' }, env)).rejects.toMatchObject({ raison: 'valeur_invalide' });
  });
});

describe('coffre : isolement entre tenants et entre apps', () => {
  it('un tenant ne lit jamais le secret d\'un autre (lecture serveur ni rotation ni suppression)', async () => {
    const db = fauxDb() as unknown as Db & ReturnType<typeof fauxDb>;
    const v = await poser(db, base, env);
    expect(await lireClair(db, { tenantId: T2, id: v.id, auteur: 'x' }, env)).toBeNull();
    await expect(tourner(db, { tenantId: T2, id: v.id, valeur: 'nouvelle-valeur-99', auteur: 'x' }, env)).rejects.toMatchObject({ statut: 404 });
    expect(await supprimer(db, { tenantId: T2, id: v.id, auteur: 'x' })).toBe(false);
    expect(db.secrets).toHaveLength(1);
  });

  it('une app ne lit que ses secrets : pas ceux d\'une autre app, ni ceux sans app', async () => {
    const db = fauxDb() as unknown as Db;
    await poser(db, base, env); // app twenty
    await poser(db, { ...base, nom: 'Notifuse clé', app: 'notifuse', valeur: 'autre-valeur-123456' }, env);
    await poser(db, { ...base, nom: 'Sans app', app: null, valeur: 'sans-app-valeur-1' }, env);
    expect(await lireParApp(db, { tenantId: T1, app: 'twenty', nom: 'Mistral du CRM' }, env)).toBe(VALEUR);
    expect(await lireParApp(db, { tenantId: T1, app: 'twenty', nom: 'Notifuse clé' }, env)).toBeNull();
    expect(await lireParApp(db, { tenantId: T1, app: 'twenty', nom: 'Sans app' }, env)).toBeNull();
    expect(await lireParApp(db, { tenantId: T1, app: 'notifuse', nom: 'Mistral du CRM' }, env)).toBeNull();
  });

  it('un espace suspendu ne livre plus rien à son app', async () => {
    const db = fauxDb() as unknown as Db;
    await poser(db, { ...base, tenantId: T2 }, env);
    expect(await lireParApp(db, { tenantId: T2, app: 'twenty', nom: 'Mistral du CRM' }, env)).toBeNull();
  });
});

describe('coffre : audit', () => {
  it('chaque lecture écrit une ligne d\'audit sans valeur', async () => {
    const db = fauxDb() as unknown as Db & ReturnType<typeof fauxDb>;
    const v = await poser(db, base, env);
    await lireClair(db, { tenantId: T1, id: v.id, auteur: 'r@veridian.site' }, env);
    await lireParApp(db, { tenantId: T1, app: 'twenty', nom: 'Mistral du CRM' }, env);
    const actions = db.audits.map((a) => a.action);
    expect(actions).toEqual(['coffre.pose', 'coffre.lecture', 'coffre.lecture_app']);
    expect(JSON.stringify(db.audits)).not.toContain(VALEUR);
    expect(db.audits[2].actor).toBe('app:twenty');
  });

  it('si l\'audit échoue, aucune valeur ne sort', async () => {
    const sain = fauxDb() as unknown as Db & ReturnType<typeof fauxDb>;
    const v = await poser(sain, base, env);
    const casse = fauxDb({ auditEchoue: true }) as unknown as Db & ReturnType<typeof fauxDb>;
    casse.secrets.push(...sain.secrets);
    await expect(lireClair(casse, { tenantId: T1, id: v.id, auteur: 'x' }, env)).rejects.toThrow('audit indisponible');
    await expect(lireParApp(casse, { tenantId: T1, app: 'twenty', nom: 'Mistral du CRM' }, env)).rejects.toThrow('audit indisponible');
  });
});

describe('coffre : rotation et suppression', () => {
  it('une rotation remplace la valeur ; la même valeur est refusée', async () => {
    const db = fauxDb() as unknown as Db;
    const v = await poser(db, base, env);
    await expect(tourner(db, { tenantId: T1, id: v.id, valeur: VALEUR, auteur: 'x' }, env)).rejects.toMatchObject({ raison: 'valeur_identique' });
    const nouvelle = 'nouvelle-valeur-987654';
    const r = await tourner(db, { tenantId: T1, id: v.id, valeur: nouvelle, auteur: 'x' }, env);
    expect(JSON.stringify(r)).not.toContain(nouvelle);
    expect(await lireParApp(db, { tenantId: T1, app: 'twenty', nom: 'Mistral du CRM' }, env)).toBe(nouvelle);
  });

  it('supprimer retire le secret', async () => {
    const db = fauxDb() as unknown as Db & ReturnType<typeof fauxDb>;
    const v = await poser(db, base, env);
    expect(await supprimer(db, { tenantId: T1, id: v.id, auteur: 'x' })).toBe(true);
    expect(await lireParApp(db, { tenantId: T1, app: 'twenty', nom: 'Mistral du CRM' }, env)).toBeNull();
  });
});
