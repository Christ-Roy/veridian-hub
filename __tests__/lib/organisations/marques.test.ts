// @vitest-environment node
/** La marque au bout d'un lien d'outil : lue sur l'adresse seule, sur les liens réels d'ASD d'abord. */
import { describe, expect, it } from 'vitest';

import { MARQUES, marqueDe } from '@/lib/organisations/marques';

describe('marqueDe', () => {
  it('les cinq outils d\'ASD : Dolibarr, Infomaniak, Medusa et Stripe reconnus, la boutique (site du client) non', () => {
    expect(marqueDe('https://animalservicesdistribution.fr/doli26/custom/ssoasd/start.php')?.slug).toBe('dolibarr');
    expect(marqueDe('https://mail.infomaniak.com/')?.slug).toBe('infomaniak');
    expect(marqueDe('https://medusa.animal-services-distribution.com/app')?.slug).toBe('medusa');
    expect(marqueDe('https://dashboard.stripe.com/')?.slug).toBe('stripe');
    expect(marqueDe('https://www.animal-services-distribution.com/boutique/')).toBeNull();
  });
  it('Google : chaque service le sien ; un faux domaine ne passe pas pour la marque', () => {
    expect(marqueDe('https://drive.google.com/drive/my-drive')?.slug).toBe('googledrive');
    expect(marqueDe('https://mail.google.com/mail/u/0/')?.slug).toBe('gmail');
    expect(marqueDe('https://docs.google.com/spreadsheets/d/x')?.slug).toBe('googlesheets');
    expect(marqueDe('https://calendar.google.com/')?.slug).toBe('googlecalendar');
    expect(marqueDe('https://stripe.com.exemple.fr/')).toBeNull();
    expect(marqueDe('https://faux-stripe.com/')).toBeNull();
    expect(marqueDe('https://exemple.fr/dolce/')).toBeNull();
    expect(marqueDe('pas une adresse')).toBeNull();
  });
  it('chaque marque a un tracé SVG et une couleur hexadécimale', () => {
    for (const m of Object.values(MARQUES)) {
      expect(m.hex).toMatch(/^[0-9A-F]{6}$/);
      expect(m.trace).toMatch(/^M/);
    }
  });
});
