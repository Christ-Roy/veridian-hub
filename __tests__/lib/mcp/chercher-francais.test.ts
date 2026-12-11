/**
 * Garde (06/12) : un besoin en français trouve l'outil anglais d'une app. Avant : « lister les sociétés » rendait
 * twenty.update_many_devis_liste et jamais find_many_companies (compte de démonstration ChatGPT, cas 3 des relecteurs).
 */
import { describe, expect, it } from 'vitest';

import { chercher } from '@/lib/mcp/catalogue';

const o = (nom: string, description: string) => ({ nom, description, app: nom.split('.')[0], inputSchema: { type: 'object' } }) as never;
const CRM = [
  o('twenty.find_many_blocklists', 'Find Blocklist records with filters. Returns a list of blocklist entries.'),
  o('twenty.update_many_devis_liste', 'Apply the SAME field values to all Devis records matching a filter.'),
  o('twenty.find_many_companies', 'Find Company records with filters.'),
  o('twenty.create_one_person', 'Create one Person record.'),
  o('twenty.find_many_people', 'Find Person records with filters.'),
  o('twenty.delete_one_company', 'Delete one Company record.'),
  o('analytics.list_sites', 'List the sites of the organization.'),
];
const premier = (besoin: string, app?: string) => (chercher(CRM, besoin, app)[0] as unknown as { nom: string } | undefined)?.nom;

describe('chercher_outils en français', () => {
  it('« lister les sociétés » trouve find_many_companies, pas le devis', () => {
    expect(premier('lister les sociétés', 'twenty')).toBe('twenty.find_many_companies');
    // Sans app : « liste » ne doit pas peser plus que « sociétés » (mesuré en prod : find_many_blocklists passait devant).
    expect(premier('Liste les sociétés de mon CRM')).toBe('twenty.find_many_companies');
  });
  it('contacts, création, sites', () => {
    expect(premier('voir mes contacts', 'twenty')).toBe('twenty.find_many_people');
    expect(premier('créer un contact', 'twenty')).toBe('twenty.create_one_person');
    expect(premier('lister mes sites', 'analytics')).toBe('analytics.list_sites');
  });
  it('un besoin anglais marche toujours', () => {
    expect(premier('find companies')).toBe('twenty.find_many_companies');
  });
});
