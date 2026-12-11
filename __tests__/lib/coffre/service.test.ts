// Le service complet contre un magasin EN MÉMOIRE (sans Prisma) : mêmes gardes que la prod (isolement tenant, périmètre
// d'app, audit, rotation, suppression).
import { describe, expect, it } from 'vitest';

import { contexteGenre, ouvrir } from '@/lib/coffre/chiffre';
import { memoire } from '@/lib/coffre/magasin-memoire';
import { ErreurCoffre, lireClair, lireParApp, lister, poser, supprimer, tourner } from '@/lib/coffre/service';

const env = { VAULT_ENC_KEY: 'k'.repeat(43) } as NodeJS.ProcessEnv;
const T1 = '11111111-1111-4111-8111-111111111111';
const T2 = '22222222-2222-4222-8222-222222222222';
const VALEUR = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123';

const monde = () => memoire({ espaces: [{ id: T1, statut: 'actif' }, { id: T2, statut: 'suspendu' }] });

const base = { tenantId: T1, nom: 'Mistral du CRM', genre: 'cle-ia', app: 'twenty', valeur: VALEUR, auteur: 'r@veridian.site' };

describe('coffre : pose et liste', () => {
  it('la pose ne renvoie aucune valeur ni scellé, et le magasin ne voit que le scellé', async () => {
    const m = monde();
    const v = await poser(m.ports, base, env);
    expect(JSON.stringify(v)).not.toContain(VALEUR);
    expect(v.fin).toBe(VALEUR.slice(-4));
    const ligne = m.secrets[0];
    expect(ligne.scelle).not.toContain(VALEUR);
    expect(ouvrir(ligne.scelle, contexteGenre('cle-ia'), 'v2', env)).toBe(VALEUR);
  });

  it('une liste ne renvoie jamais de valeur, de scellé ni d\'empreinte', async () => {
    const m = monde();
    await poser(m.ports, base, env);
    const liste = await lister(m.ports, T1);
    expect(liste).toHaveLength(1);
    const texte = JSON.stringify(liste);
    expect(texte).not.toContain(VALEUR);
    expect(texte).not.toContain('scelle');
    expect(texte).not.toContain('empreinte');
  });

  it('un nom déjà pris dans le même tenant est refusé (409), un nom identique ailleurs est permis', async () => {
    const m = monde();
    await poser(m.ports, base, env);
    await expect(poser(m.ports, base, env)).rejects.toMatchObject({ raison: 'nom_pris', statut: 409 });
    await expect(poser(m.ports, { ...base, tenantId: T2 }, env)).resolves.toBeDefined();
  });

  it('refuse un genre, une app, un nom ou une valeur hors contrat', async () => {
    const m = monde();
    await expect(poser(m.ports, { ...base, genre: 'inconnu' }, env)).rejects.toBeInstanceOf(ErreurCoffre);
    await expect(poser(m.ports, { ...base, app: 'Mauvaise App!' }, env)).rejects.toMatchObject({ raison: 'app_invalide' });
    await expect(poser(m.ports, { ...base, nom: 'x' }, env)).rejects.toMatchObject({ raison: 'nom_invalide' });
    await expect(poser(m.ports, { ...base, valeur: 'avec espace ici' }, env)).rejects.toMatchObject({ raison: 'valeur_invalide' });
  });
});

describe('coffre : isolement entre tenants et entre apps', () => {
  it('un tenant ne lit jamais le secret d\'un autre (lecture serveur, rotation, suppression)', async () => {
    const m = monde();
    const v = await poser(m.ports, base, env);
    expect(await lireClair(m.ports, { tenantId: T2, id: v.id, auteur: 'x' }, env)).toBeNull();
    await expect(tourner(m.ports, { tenantId: T2, id: v.id, valeur: 'nouvelle-valeur-99', auteur: 'x' }, env)).rejects.toMatchObject({ statut: 404 });
    expect(await supprimer(m.ports, { tenantId: T2, id: v.id, auteur: 'x' })).toBe(false);
    expect(m.secrets).toHaveLength(1);
  });

  it('une app ne lit que ses secrets : pas ceux d\'une autre app, ni ceux sans app', async () => {
    const m = monde();
    await poser(m.ports, base, env); // app twenty
    await poser(m.ports, { ...base, nom: 'Notifuse clé', app: 'notifuse', valeur: 'autre-valeur-123456' }, env);
    await poser(m.ports, { ...base, nom: 'Sans app', app: null, valeur: 'sans-app-valeur-1' }, env);
    expect(await lireParApp(m.ports, { tenantId: T1, app: 'twenty', nom: 'Mistral du CRM' }, env)).toBe(VALEUR);
    expect(await lireParApp(m.ports, { tenantId: T1, app: 'twenty', nom: 'Notifuse clé' }, env)).toBeNull();
    expect(await lireParApp(m.ports, { tenantId: T1, app: 'twenty', nom: 'Sans app' }, env)).toBeNull();
    expect(await lireParApp(m.ports, { tenantId: T1, app: 'notifuse', nom: 'Mistral du CRM' }, env)).toBeNull();
  });

  it('un espace suspendu ne livre plus rien à son app', async () => {
    const m = monde();
    await poser(m.ports, { ...base, tenantId: T2 }, env);
    expect(await lireParApp(m.ports, { tenantId: T2, app: 'twenty', nom: 'Mistral du CRM' }, env)).toBeNull();
  });
});

describe('coffre : audit', () => {
  it('chaque lecture écrit une ligne d\'audit sans valeur', async () => {
    const m = monde();
    const v = await poser(m.ports, base, env);
    await lireClair(m.ports, { tenantId: T1, id: v.id, auteur: 'r@veridian.site' }, env);
    await lireParApp(m.ports, { tenantId: T1, app: 'twenty', nom: 'Mistral du CRM' }, env);
    expect(m.journal.map((a) => a.action)).toEqual(['coffre.pose', 'coffre.lecture', 'coffre.lecture_app']);
    expect(JSON.stringify(m.journal)).not.toContain(VALEUR);
    expect(m.journal[2].actor).toBe('app:twenty');
  });

  it('si l\'audit échoue, aucune valeur ne sort', async () => {
    const m = monde();
    const v = await poser(m.ports, base, env);
    const casse = { ...m.ports, journal: { ecrire: async () => { throw new Error('audit indisponible'); } } };
    await expect(lireClair(casse, { tenantId: T1, id: v.id, auteur: 'x' }, env)).rejects.toThrow('audit indisponible');
    await expect(lireParApp(casse, { tenantId: T1, app: 'twenty', nom: 'Mistral du CRM' }, env)).rejects.toThrow('audit indisponible');
  });
});

describe('coffre : rotation et suppression', () => {
  it('une rotation remplace la valeur ; la même valeur est refusée', async () => {
    const m = monde();
    const v = await poser(m.ports, base, env);
    await expect(tourner(m.ports, { tenantId: T1, id: v.id, valeur: VALEUR, auteur: 'x' }, env)).rejects.toMatchObject({ raison: 'valeur_identique' });
    const nouvelle = 'nouvelle-valeur-987654';
    const r = await tourner(m.ports, { tenantId: T1, id: v.id, valeur: nouvelle, auteur: 'x' }, env);
    expect(JSON.stringify(r)).not.toContain(nouvelle);
    expect(await lireParApp(m.ports, { tenantId: T1, app: 'twenty', nom: 'Mistral du CRM' }, env)).toBe(nouvelle);
  });

  it('supprimer retire le secret', async () => {
    const m = monde();
    const v = await poser(m.ports, base, env);
    expect(await supprimer(m.ports, { tenantId: T1, id: v.id, auteur: 'x' })).toBe(true);
    expect(await lireParApp(m.ports, { tenantId: T1, app: 'twenty', nom: 'Mistral du CRM' }, env)).toBeNull();
  });
});
