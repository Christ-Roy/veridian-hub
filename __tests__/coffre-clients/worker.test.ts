// @vitest-environment node
// Worker coffre-clients (VER-284) : jeton, périmètre, app, audit, alerte, révocation, chiffrement en enveloppe.
import { beforeAll, describe, expect, it } from 'vitest';

import { ouvrirScelle, ScelleIllisible } from '@/workers/coffre-clients/src/chiffre';

import { ALERTE_SECRET, MAITRE, MAITRE_AUTRE, nouvelleCle, jeton, monde, ORG, ORG2, type Cle, type Monde } from './harnais';
import { signerCorps } from '@/workers/coffre-clients/src/alerte';

let cle: Cle;
let m: Monde;
const VALEUR = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123';

beforeAll(async () => {
  cle = await nouvelleCle();
});

const toutes = ['coffre:lecture', 'coffre:ecriture', 'coffre:gestion'] as const;

async function poserUn(t: string, nom = 'Mistral du CRM', app: string | null = 'twenty', valeur = VALEUR) {
  return m.appeler('POST', '/secrets', { jeton: t, corps: { nom, genre: 'cle-ia', app, valeur } });
}

describe('coffre-clients : jeton', () => {
  it('jeton absent : refusé (401)', async () => {
    m = monde(cle);
    const r = await m.appeler('GET', '/secrets');
    expect(r.statut).toBe(401);
    expect(r.corps.erreur).toBe('jeton_absent');
  });

  it('jeton faux : une autre clé ne passe pas (401)', async () => {
    m = monde(cle);
    // Clé inconnue du JWKS : refusée par son identifiant.
    const inconnue = await nouvelleCle('cle-intruse');
    const r1 = await m.appeler('GET', '/secrets', { jeton: await jeton(inconnue, { scope: ['coffre:lecture'] }) });
    expect(r1.statut).toBe(401);
    expect(r1.corps.erreur).toBe('cle_inconnue');
    // Même identifiant que la vraie clé, mais signé par une autre : la signature échoue.
    const faussaire = await nouvelleCle(cle.kid);
    const r2 = await m.appeler('GET', '/secrets', { jeton: await jeton(faussaire, { scope: ['coffre:lecture'] }) });
    expect(r2.statut).toBe(401);
    expect(r2.corps.erreur).toBe('signature');
  });

  it('jeton expiré : refusé (401)', async () => {
    m = monde(cle);
    const r = await m.appeler('GET', '/secrets', { jeton: await jeton(cle, { dureeS: -10, iatDecalS: -400 }) });
    expect(r.statut).toBe(401);
    expect(r.corps.erreur).toBe('expire');
  });

  it('audience autre que coffre : refusé (401)', async () => {
    m = monde(cle);
    const r = await m.appeler('GET', '/secrets', { jeton: await jeton(cle, { aud: 'hub-programme' }) });
    expect(r.statut).toBe(401);
    expect(r.corps.erreur).toBe('audience');
  });

  it('émetteur autre que le Hub : refusé (401)', async () => {
    m = monde(cle);
    const r = await m.appeler('GET', '/secrets', { jeton: await jeton(cle, { iss: 'https://evil.example' }) });
    expect(r.statut).toBe(401);
    expect(r.corps.erreur).toBe('emetteur');
  });

  it('durée supérieure à 5 minutes : refusé (401)', async () => {
    m = monde(cle);
    const r = await m.appeler('GET', '/secrets', { jeton: await jeton(cle, { dureeS: 600 }) });
    expect(r.statut).toBe(401);
    expect(r.corps.erreur).toBe('duree');
  });

  it('portée absente : 403', async () => {
    m = monde(cle);
    const r = await m.appeler('POST', '/secrets', { jeton: await jeton(cle, { scope: ['coffre:lecture'] }), corps: { nom: 'x y', genre: 'autre', valeur: VALEUR } });
    expect(r.statut).toBe(403);
    expect(r.corps.erreur).toBe('portee_absente');
  });

  it('révocation : la clé retirée du JWKS ne vaut plus, même pour un jeton encore dans sa durée', async () => {
    m = monde(cle);
    const t = await jeton(cle, { scope: ['coffre:lecture'] });
    expect((await m.appeler('GET', '/secrets', { jeton: t })).statut).toBe(200);
    // Le Hub tourne sa clé : l'ancienne sort du JWKS.
    const nouvelle = await nouvelleCle('cle-apres-rotation');
    m.jwks.keys = [nouvelle.publique];
    // Le JWKS est mémorisé 5 min : on avance l'horloge au-delà de cette durée, puis la clé retirée ne vaut plus.
    m.deps.maintenant = () => Date.now() + 310_000;
    const r = await m.appeler('GET', '/secrets', { jeton: t });
    expect(r.statut).toBe(401);
    expect(r.corps.erreur).toBe('cle_inconnue');
  });
});

describe('coffre-clients : périmètre', () => {
  it('autre organisation : un secret d\'une autre organisation est introuvable', async () => {
    m = monde(cle);
    const autreOrg = await jeton(cle, { org: ORG2, scope: ['coffre:ecriture', 'coffre:lecture'] });
    await poserUn(autreOrg, 'Secret autre org');
    const moi = await jeton(cle, { org: ORG, scope: ['coffre:lecture'] });
    const r = await m.appeler('GET', '/secrets/valeur?nom=Secret%20autre%20org', { jeton: moi });
    expect(r.statut).toBe(404);
    expect((await m.appeler('GET', '/secrets', { jeton: moi })).corps.secrets).toEqual([]);
  });

  it('autre app : une app ne lit pas le secret d\'une autre app (403)', async () => {
    m = monde(cle);
    const admin = await jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'] });
    await poserUn(admin, 'Clé Notifuse', 'notifuse', 'valeur-notifuse-99887');
    const crm = await jeton(cle, { sujet: 'service', app: 'twenty', sub: 'app:twenty', scope: ['coffre:lecture'] });
    const r = await m.appeler('GET', '/secrets/valeur?nom=Cl%C3%A9%20Notifuse', { jeton: crm });
    expect(r.statut).toBe(403);
    expect(r.corps.erreur).toBe('app_refusee');
    // Et la liste ne lui montre pas ce qui n'est pas à elle.
    expect((await m.appeler('GET', '/secrets', { jeton: crm })).corps.secrets).toEqual([]);
  });

  it('une personne ne lit jamais une valeur (403), même avec la portée de lecture', async () => {
    m = monde(cle);
    const admin = await jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'] });
    await poserUn(admin);
    const personne = await jeton(cle, { sujet: 'personne', sub: 'hub-robert', scope: ['coffre:lecture'] });
    const r = await m.appeler('GET', '/secrets/valeur?nom=Mistral%20du%20CRM', { jeton: personne });
    expect(r.statut).toBe(403);
    expect(r.corps.erreur).toBe('sujet_refuse');
    expect(JSON.stringify(r.corps)).not.toContain(VALEUR);
  });

  it('une liste ne renvoie jamais de valeur ni de scellé', async () => {
    m = monde(cle);
    const t = await jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'] });
    await poserUn(t);
    const r = await m.appeler('GET', '/secrets', { jeton: t });
    expect(r.statut).toBe(200);
    const texte = JSON.stringify(r.corps);
    expect(texte).not.toContain(VALEUR);
    expect(texte).not.toContain('scelle');
    expect(texte).not.toContain('empreinte');
  });
});

describe('coffre-clients : chiffrement', () => {
  it('la valeur est chiffrée en D1 : le scellé ne contient pas la valeur et se relit avec la maîtresse seule', async () => {
    m = monde(cle);
    const t = await jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'] });
    await poserUn(t);
    const ligne = m.sql.prepare('SELECT scelle, empreinte FROM secrets').get() as { scelle: string; empreinte: string };
    expect(ligne.scelle.startsWith('v3.')).toBe(true);
    expect(ligne.scelle).not.toContain(VALEUR);
    expect(ligne.empreinte).not.toContain(VALEUR);
    expect(await ouvrirScelle(ligne.scelle, ORG, 'Mistral du CRM', MAITRE)).toBe(VALEUR);
  });

  it('sans la maîtresse (ou avec une autre), le scellé est illisible', async () => {
    m = monde(cle);
    const t = await jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'] });
    await poserUn(t);
    const ligne = m.sql.prepare('SELECT scelle FROM secrets').get() as { scelle: string };
    await expect(ouvrirScelle(ligne.scelle, ORG, 'Mistral du CRM', MAITRE_AUTRE)).rejects.toBeInstanceOf(ScelleIllisible);
  });

  it('un scellé copié sous un autre nom ou une autre organisation ne s\'ouvre pas (données associées)', async () => {
    m = monde(cle);
    const t = await jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'] });
    await poserUn(t);
    const ligne = m.sql.prepare('SELECT scelle FROM secrets').get() as { scelle: string };
    await expect(ouvrirScelle(ligne.scelle, ORG, 'Autre nom', MAITRE)).rejects.toBeInstanceOf(ScelleIllisible);
    await expect(ouvrirScelle(ligne.scelle, ORG2, 'Mistral du CRM', MAITRE)).rejects.toBeInstanceOf(ScelleIllisible);
  });

  it('une valeur refusée (espace, trop courte) ne touche pas la base', async () => {
    m = monde(cle);
    const t = await jeton(cle, { scope: ['coffre:ecriture'] });
    expect((await poserUn(t, 'Ok', 'twenty', 'avec espace')).corps.erreur).toBe('valeur_invalide');
    expect((m.sql.prepare('SELECT COUNT(*) AS n FROM secrets').get() as { n: number }).n).toBe(0);
  });
});

describe('coffre-clients : audit', () => {
  it('chaque écriture et lecture s\'audite, sans valeur ; la consultation d\'audit demande la gestion', async () => {
    m = monde(cle);
    const t = await jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture', 'coffre:gestion'], sub: 'compte-admin' });
    const pose = await poserUn(t);
    const id = pose.corps.id as string;
    await m.appeler('GET', '/secrets/valeur?nom=Mistral%20du%20CRM', { jeton: t });
    await m.appeler('PUT', `/secrets/${id}`, { jeton: t, corps: { valeur: 'nouvelle-valeur-98765' } });
    await m.appeler('DELETE', `/secrets/${id}`, { jeton: t });
    const audit = await m.appeler('GET', '/audit', { jeton: t });
    expect(audit.statut).toBe(200);
    const actions = (audit.corps.audit as Array<{ action: string }>).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['coffre.pose', 'coffre.lecture', 'coffre.rotation', 'coffre.suppression']));
    const texte = JSON.stringify(audit.corps);
    expect(texte).not.toContain(VALEUR);
    expect(texte).not.toContain('nouvelle-valeur-98765');
    const sansGestion = await jeton(cle, { scope: ['coffre:lecture'] });
    expect((await m.appeler('GET', '/audit', { jeton: sansGestion })).statut).toBe(403);
  });
});

describe('coffre-clients : alerte de volume', () => {
  it('au-delà du seuil, le Hub est prévenu une fois par heure, par un POST signé sans valeur', async () => {
    m = monde(cle, { SEUIL_LECTURES_HEURE: '3' });
    const admin = await jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'] });
    await poserUn(admin);
    const lecteur = await jeton(cle, { scope: ['coffre:lecture'], sub: 'compte-service' });
    for (let i = 0; i < 3; i++) expect((await m.appeler('GET', '/secrets/valeur?nom=Mistral%20du%20CRM', { jeton: lecteur })).statut).toBe(200);
    expect(m.alertes.length).toBe(0);
    await m.appeler('GET', '/secrets/valeur?nom=Mistral%20du%20CRM', { jeton: lecteur });
    expect(m.alertes.length).toBe(1);
    // Encore au-dessus : pas de second envoi dans la même heure.
    await m.appeler('GET', '/secrets/valeur?nom=Mistral%20du%20CRM', { jeton: lecteur });
    expect(m.alertes.length).toBe(1);

    const envoi = m.alertes[0];
    const corps = String(envoi.init?.body ?? '');
    const headers = envoi.init?.headers as Record<string, string>;
    expect(JSON.parse(corps)).toMatchObject({ evenement: 'coffre.lecture_anormale', org: ORG, seuil: 3 });
    expect(corps).not.toContain(VALEUR);
    // La signature est celle attendue avec le secret partagé.
    expect(headers['x-coffre-signature']).toBe(await signerCorps(ALERTE_SECRET, Number(headers['x-coffre-horodatage']), corps));
  });

  it('sous le seuil, aucune alerte', async () => {
    m = monde(cle, { SEUIL_LECTURES_HEURE: '50' });
    const admin = await jeton(cle, { scope: ['coffre:ecriture', 'coffre:lecture'] });
    await poserUn(admin);
    const lecteur = await jeton(cle, { scope: ['coffre:lecture'] });
    for (let i = 0; i < 5; i++) await m.appeler('GET', '/secrets/valeur?nom=Mistral%20du%20CRM', { jeton: lecteur });
    expect(m.alertes.length).toBe(0);
  });
});
