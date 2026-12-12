/**
 * Déconnexion depuis une app (fin de session OIDC, `end_session` avec `id_token_hint`) : elle coupe AUSSI la session du Hub.
 * Sans cela (mesuré le 11/12, cas 66-B), « Se déconnecter » dans Prospection fermait la session du fournisseur OIDC, mais le
 * cookie de session du Hub survivait : la personne restait connectée au Hub, et le prochain `prompt=none` la reconnectait.
 *
 * Le cookie Auth.js du Hub est scopé au seul hôte du Hub (pas de `domain`, chemin `/`), éventuellement découpé en morceaux
 * `.0`, `.1`… ; le cookie d'indice `veridian-session-hint` est posé sur le domaine parent (`.veridian.site` en prod). hub-oidc
 * sert le même hôte (`/oidc`) : il peut les effacer dans sa réponse. Ne lève jamais (une déconnexion ne doit pas échouer).
 */
export const MORCEAUX_MAX = 4;

/** Domaine parent du Hub (`app.veridian.site` → `.veridian.site`), celui du cookie d'indice ; rien en local. */
export function domaineIndice(hubPublic) {
  try {
    const hote = new URL(hubPublic).hostname;
    if (hote === 'localhost' || /^[\d.]+$/.test(hote)) return undefined;
    const parties = hote.split('.');
    return parties.length > 2 ? `.${parties.slice(1).join('.')}` : undefined;
  } catch {
    return undefined;
  }
}

export function effacerSessionHub(ctx, { hubPublic, prod = process.env.NODE_ENV === 'production', journal = console } = {}) {
  const base = prod ? '__Secure-authjs.session-token' : 'authjs.session-token';
  const commun = { path: '/', secure: prod, httpOnly: true, sameSite: 'lax', overwrite: true };
  try {
    for (const nom of [base, ...Array.from({ length: MORCEAUX_MAX }, (_, i) => `${base}.${i}`)]) ctx.cookies.set(nom, null, commun);
    ctx.cookies.set('veridian-session-hint', null, { ...commun, httpOnly: false, domain: domaineIndice(hubPublic) });
    journal.info?.('[oidc][fin-session] session du Hub effacée avec celle du fournisseur');
  } catch (err) {
    journal.warn?.(`[oidc][fin-session][echec] ${err?.message}`);
  }
}

/**
 * Révocation côté serveur (12/12, faille mesurée par Analytics) : effacer le cookie ne suffisait pas, une copie gardée dans un autre
 * navigateur rentrait encore. `end_session.success` marque le contexte (`marquerFinSession`) ; l'intergiciel `revoquerAuHub`, après
 * la réponse d'oidc-provider, demande au Hub de révoquer la session de ce cookie et l'ATTEND : la page suivante la trouve révoquée.
 * Ne lève jamais : un Hub injoignable se journalise, la déconnexion se finit.
 */
export function marquerFinSession(ctx) {
  try {
    ctx.state.finSessionHub = ctx.get('cookie') || '';
  } catch {
    /* contexte sans état : rien à révoquer */
  }
}

export function revoquerAuHub(hub, journal = console) {
  return async (ctx, next) => {
    await next();
    const cookie = ctx.state?.finSessionHub;
    if (typeof cookie !== 'string' || !cookie) return;
    const r = await hub.finSession(cookie).catch(() => ({ etat: 'indisponible' }));
    if (r?.etat === 'indisponible') journal.warn?.('[oidc][fin-session][echec] le Hub n\'a pas confirmé la révocation de la session');
    else journal.info?.('[oidc][fin-session] session du Hub révoquée côté serveur');
  };
}
