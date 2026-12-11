/**
 * Comptes de sonde (VER-283, demande parente 11/12, docs/CONTRAT-CLI.md « Comptes de sonde »). Une sonde de prod se connecte avec une
 * adresse dédiée, jamais celle d'une personne. Garde : seule une adresse `sonde-…@test.veridian.site` peut être une sonde.
 */
export const DOMAINE_SONDE = 'test.veridian.site';
export const PREFIXE_SONDE = 'sonde-';
/** Portée réservée aux comptes de service PLATEFORME. */
export const PORTEE_SONDE = 'sonde';

const FORME = /^sonde-[a-z0-9][a-z0-9.+-]{0,63}@test\.veridian\.site$/;

/** Vrai seulement pour une adresse de sonde : préfixe `sonde-`, domaine `test.veridian.site`, en minuscules. */
export function adresseSondeValide(adresse: string): boolean {
  return FORME.test(adresse.trim().toLowerCase());
}
