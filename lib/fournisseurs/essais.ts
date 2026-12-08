/**
 * Essais réels d'une connexion à un fournisseur (page d'administration « Intégrations », 08/12) : lire le dernier mail, s'envoyer un mail TEST, lire
 * l'agenda, lister des fichiers, relire le profil. Chaque appel part avec le jeton d'accès de l'espace (`jetonPour`), par la sortie gardée, vers un hôte
 * d'API figé ici ; il est chronométré et journalisé (heure, méthode, route sans paramètres, code HTTP, durée, erreur). Le jeton n'est jamais rendu ni
 * journalisé. Le journal ne garde aucun contenu (ni objet de mail, ni nom de fichier) : le résumé lisible ne vit que dans la réponse à l'administrateur.
 */
import type { PrismaClient } from '@prisma/client';

import { writeAuditLog } from '@/lib/admin/audit-log';
import { fetchGarde } from '@/lib/federation/sortie';

import { jetonPour, type Db as DbConnexion } from './connexion';
import type { Fournisseur } from './registre';

const DELAI_MS = 10_000;

export type AppelJournal = { heure: string; methode: string; route: string; statut: number | null; duree_ms: number; erreur?: string };
export type ResultatEssai = { ok: boolean; resume: string; appels: AppelJournal[]; erreur?: string };

type Appeler = (url: string, o?: { method?: string; body?: string; type?: string }) => Promise<{ statut: number; json: unknown }>;
type Ctx = { compte: string | null; appeler: Appeler; maintenant: Date };
export type Essai = { cle: string; nom: string; usage: string | null; hotes: readonly string[]; executer: (c: Ctx) => Promise<string> };

/** Une erreur d'API lisible, sans rien de ce qu'elle porte d'autre que son code. */
class ErreurApi extends Error {
  constructor(public readonly statut: number, code: string) {
    super(code);
  }
}
const exiger = (r: { statut: number; json: unknown }, attendu = (s: number) => s >= 200 && s < 300) => {
  if (!attendu(r.statut)) {
    const j = r.json as { error?: { code?: unknown; message?: unknown } | string } | null;
    const code = typeof j?.error === 'string' ? j.error : typeof j?.error?.code === 'string' ? j.error.code : `http_${r.statut}`;
    throw new ErreurApi(r.statut, String(code).slice(0, 80));
  }
  return r.json as Record<string, unknown>;
};
const court = (s: unknown, n = 80) => (typeof s === 'string' ? (s.length > n ? `${s.slice(0, n)}…` : s) : '');
const date = (d: Date) => d.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' });
const objetTest = (f: string, d: Date) => `TEST Veridian intégrations, envoi ${f}, ${date(d)}`;
const CORPS_TEST = 'Message de test envoyé par la page Intégrations du Hub Veridian. Aucune action à faire.';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const MS_HOTES = ['graph.microsoft.com'] as const;

const microsoft: Essai[] = [
  {
    cle: 'profil', nom: 'Profil du compte', usage: null, hotes: MS_HOTES,
    executer: async ({ appeler }) => {
      const j = exiger(await appeler(`${GRAPH}/me?$select=displayName,mail,userPrincipalName`));
      return `${court(j.displayName)} (${court(j.mail ?? j.userPrincipalName)})`;
    },
  },
  {
    cle: 'dernier_mail', nom: 'Lire le dernier mail', usage: 'mail', hotes: MS_HOTES,
    executer: async ({ appeler }) => {
      const j = exiger(await appeler(`${GRAPH}/me/messages?$top=1&$select=subject,from,receivedDateTime&$orderby=receivedDateTime%20desc`));
      const m = (j.value as { subject?: string; receivedDateTime?: string; from?: { emailAddress?: { address?: string } } }[] | undefined)?.[0];
      return m ? `« ${court(m.subject)} » de ${court(m.from?.emailAddress?.address)}, reçu le ${m.receivedDateTime ? date(new Date(m.receivedDateTime)) : '?'}` : 'Boîte vide.';
    },
  },
  {
    cle: 'envoi_test', nom: 'M’envoyer un mail TEST', usage: 'mail', hotes: MS_HOTES,
    executer: async ({ appeler, compte, maintenant }) => {
      if (!compte) throw new ErreurApi(0, 'adresse_du_compte_inconnue');
      const objet = objetTest('Microsoft', maintenant);
      const message = { subject: objet, body: { contentType: 'Text', content: CORPS_TEST }, toRecipients: [{ emailAddress: { address: compte } }] };
      exiger(await appeler(`${GRAPH}/me/sendMail`, { method: 'POST', body: JSON.stringify({ message, saveToSentItems: true }) }));
      return `Envoyé à ${compte} : « ${objet} ». Relancez « Lire le dernier mail » pour le voir arriver.`;
    },
  },
  {
    cle: 'agenda', nom: 'Lire l’agenda', usage: 'agenda', hotes: MS_HOTES,
    executer: async ({ appeler, maintenant }) => {
      const debut = maintenant.toISOString();
      const fin = new Date(maintenant.getTime() + 30 * 86_400_000).toISOString();
      const j = exiger(await appeler(`${GRAPH}/me/calendarView?startDateTime=${debut}&endDateTime=${fin}&$top=5&$select=subject,start&$orderby=start/dateTime`));
      const v = (j.value as { subject?: string; start?: { dateTime?: string } }[] | undefined) ?? [];
      return v.length ? `${v.length} événement(s) dans les 30 jours, le prochain : « ${court(v[0].subject)} » le ${v[0].start?.dateTime ? date(new Date(`${v[0].start.dateTime}Z`)) : '?'}` : 'Aucun événement dans les 30 jours.';
    },
  },
  {
    cle: 'fichiers', nom: 'Lister les fichiers (OneDrive)', usage: 'fichiers', hotes: MS_HOTES,
    executer: async ({ appeler }) => {
      const j = exiger(await appeler(`${GRAPH}/me/drive/root/children?$top=5&$select=name`));
      const v = (j.value as { name?: string }[] | undefined) ?? [];
      return v.length ? `${v.length} élément(s) : ${v.map((x) => court(x.name, 40)).join(', ')}` : 'OneDrive vide.';
    },
  },
];

const G_HOTES = ['gmail.googleapis.com', 'www.googleapis.com', 'openidconnect.googleapis.com', 'people.googleapis.com'] as const;
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
/** Un mail RFC 5322 minimal, objet encodé (UTF-8), en base64url : la forme qu'attend Gmail. */
export function mailBrut(a: string, objet: string, corps: string): string {
  const entetes = [`To: ${a}`, `Subject: =?UTF-8?B?${Buffer.from(objet).toString('base64')}?=`, 'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: 8bit'];
  return Buffer.from(`${entetes.join('\r\n')}\r\n\r\n${corps}`).toString('base64url');
}

const google: Essai[] = [
  {
    cle: 'profil', nom: 'Profil du compte', usage: null, hotes: G_HOTES,
    executer: async ({ appeler }) => {
      const j = exiger(await appeler('https://openidconnect.googleapis.com/v1/userinfo'));
      return `${court(j.name)} (${court(j.email)})`;
    },
  },
  {
    cle: 'dernier_mail', nom: 'Lire le dernier mail', usage: 'mail', hotes: G_HOTES,
    executer: async ({ appeler }) => {
      const l = exiger(await appeler(`${GMAIL}/messages?maxResults=1&labelIds=INBOX`));
      const id = (l.messages as { id?: string }[] | undefined)?.[0]?.id;
      if (!id) return 'Boîte vide.';
      const m = exiger(await appeler(`${GMAIL}/messages/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`));
      const h = ((m.payload as { headers?: { name: string; value: string }[] } | undefined)?.headers ?? []).reduce<Record<string, string>>((a, x) => ({ ...a, [x.name.toLowerCase()]: x.value }), {});
      return `« ${court(h.subject)} » de ${court(h.from)}, reçu le ${m.internalDate ? date(new Date(Number(m.internalDate))) : '?'}`;
    },
  },
  {
    cle: 'envoi_test', nom: 'M’envoyer un mail TEST', usage: 'mail', hotes: G_HOTES,
    executer: async ({ appeler, compte, maintenant }) => {
      if (!compte) throw new ErreurApi(0, 'adresse_du_compte_inconnue');
      const objet = objetTest('Google', maintenant);
      exiger(await appeler(`${GMAIL}/messages/send`, { method: 'POST', body: JSON.stringify({ raw: mailBrut(compte, objet, CORPS_TEST) }) }));
      return `Envoyé à ${compte} : « ${objet} ». Relancez « Lire le dernier mail » pour le voir arriver.`;
    },
  },
  {
    cle: 'agenda', nom: 'Lire l’agenda', usage: 'agenda', hotes: G_HOTES,
    executer: async ({ appeler, maintenant }) => {
      const j = exiger(await appeler(`https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=5&singleEvents=true&orderBy=startTime&timeMin=${encodeURIComponent(maintenant.toISOString())}`));
      const v = (j.items as { summary?: string; start?: { dateTime?: string; date?: string } }[] | undefined) ?? [];
      const d = v[0]?.start?.dateTime ?? v[0]?.start?.date;
      return v.length ? `${v.length} événement(s) à venir, le prochain : « ${court(v[0].summary)} » le ${d ? date(new Date(d)) : '?'}` : 'Aucun événement à venir.';
    },
  },
  {
    cle: 'fichiers', nom: 'Lister les fichiers (Drive)', usage: 'fichiers', hotes: G_HOTES,
    executer: async ({ appeler }) => {
      const j = exiger(await appeler('https://www.googleapis.com/drive/v3/files?pageSize=5&orderBy=modifiedTime%20desc&fields=files(name)'));
      const v = (j.files as { name?: string }[] | undefined) ?? [];
      return v.length ? `${v.length} fichier(s) récents : ${v.map((x) => court(x.name, 40)).join(', ')}` : 'Drive vide.';
    },
  },
  {
    cle: 'searchconsole', nom: 'Lister les sites (Search Console)', usage: 'searchconsole', hotes: G_HOTES,
    executer: async ({ appeler }) => {
      const j = exiger(await appeler('https://www.googleapis.com/webmasters/v3/sites'));
      const v = (j.siteEntry as { siteUrl?: string }[] | undefined) ?? [];
      return v.length ? `${v.length} site(s) : ${v.slice(0, 5).map((x) => court(x.siteUrl, 50)).join(', ')}` : 'Aucun site dans la Search Console.';
    },
  },
];

const IK_HOTES = ['login.infomaniak.com', 'api.infomaniak.com'] as const;
const infomaniak: Essai[] = [
  {
    cle: 'profil', nom: 'Profil et adresse (OpenID)', usage: null, hotes: IK_HOTES,
    executer: async ({ appeler }) => {
      const j = exiger(await appeler('https://login.infomaniak.com/oauth2/userinfo'));
      return `${court(j.name ?? [j.given_name, j.family_name].filter(Boolean).join(' '))} (${court(j.email)}${j.email_verified === true ? ', adresse vérifiée' : ''})`;
    },
  },
  {
    cle: 'api_profil', nom: 'Profil par l’API Infomaniak', usage: null, hotes: IK_HOTES,
    executer: async ({ appeler }) => {
      const j = exiger(await appeler('https://api.infomaniak.com/2/profile'));
      const d = (j.data ?? {}) as { display_name?: string; email?: string };
      return `${court(d.display_name)} (${court(d.email)})`;
    },
  },
];

export const ESSAIS: Readonly<Record<string, readonly Essai[]>> = { microsoft, google, infomaniak };
export const essai = (f: string, cle: unknown): Essai | null => ESSAIS[f]?.find((e) => e.cle === cle) ?? null;

export type DepsEssai = { fetchImpl?: typeof fetchGarde; env?: NodeJS.ProcessEnv; now?: number };

/** Lance un essai pour un espace. Ne lève pas : tout échec se lit dans le résultat et dans le journal (`integration.essai`). */
export async function lancerEssai(
  i: { f: Fournisseur; e: Essai; tenantId: string; acteur: string; db: Pick<DbConnexion, 'fournisseurConnexion' | 'auditLog'> },
  d: DepsEssai = {},
): Promise<ResultatEssai> {
  const appels: AppelJournal[] = [];
  const envoi = d.fetchImpl ?? fetchGarde;
  const maintenant = new Date(d.now ?? Date.now());
  let resultat: ResultatEssai;
  const j = await jetonPour({ f: i.f, tenantId: i.tenantId, usage: i.e.usage, db: i.db }, { fetchImpl: d.fetchImpl, env: d.env, now: d.now });
  if (j.statut !== 'ok') {
    resultat = { ok: false, resume: '', appels, erreur: j.statut };
  } else {
    const appeler: Appeler = async (url, o = {}) => {
      const u = new URL(url);
      if (u.protocol !== 'https:' || !i.e.hotes.includes(u.host)) throw new ErreurApi(0, 'hote_refuse');
      const debut = Date.now();
      const ligne: AppelJournal = { heure: new Date().toISOString(), methode: o.method ?? 'GET', route: `${u.host}${u.pathname}`, statut: null, duree_ms: 0 };
      appels.push(ligne);
      try {
        const res = await envoi(url, {
          method: o.method ?? 'GET',
          headers: { authorization: `Bearer ${j.access_token}`, accept: 'application/json', ...(o.body ? { 'content-type': o.type ?? 'application/json' } : {}) },
          body: o.body,
          signal: AbortSignal.timeout(DELAI_MS),
        });
        ligne.statut = res.status;
        const texte = await res.text();
        let json: unknown = null;
        try {
          json = texte ? JSON.parse(texte) : null;
        } catch {
          json = null;
        }
        if (res.status >= 400) {
          const err = (json as { error?: { code?: unknown } | string } | null)?.error;
          ligne.erreur = (typeof err === 'string' ? err : typeof err?.code === 'string' ? err.code : `http_${res.status}`).slice(0, 80);
        }
        return { statut: res.status, json };
      } catch (err) {
        ligne.erreur = err instanceof Error ? err.message.slice(0, 80) : 'erreur';
        throw err;
      } finally {
        ligne.duree_ms = Date.now() - debut;
      }
    };
    try {
      resultat = { ok: true, resume: await i.e.executer({ compte: j.compte, appeler, maintenant }), appels };
    } catch (err) {
      resultat = { ok: false, resume: '', appels, erreur: err instanceof Error ? err.message.slice(0, 80) : 'erreur' };
    }
  }
  await writeAuditLog(i.db as PrismaClient, {
    action: 'integration.essai',
    actor: i.acteur,
    targetType: 'tenant',
    targetId: i.tenantId,
    payload: { fournisseur: i.f.cle, essai: i.e.cle, ok: resultat.ok, erreur: resultat.erreur ?? null, appels: resultat.appels } as never,
  });
  console.log(JSON.stringify({ tag: '[integration][essai]', fournisseur: i.f.cle, essai: i.e.cle, ok: resultat.ok, erreur: resultat.erreur ?? null, appels: resultat.appels.map((a) => `${a.methode} ${a.route} ${a.statut ?? '-'} ${a.duree_ms}ms`) }));
  return resultat;
}
