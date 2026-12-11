// Les outils d'une organisation hors Veridian (ERP, Stripe, webmail…), posés par l'opérateur (lib/organisations/liens.ts). Rien ne s'y active ici.
import type { IconeLien, OutilsDUneOrganisation } from '@/lib/organisations/liens';

import { ServiceCard, type ServiceCardIcon } from './ServiceCard';

export const ICONE_CARTE: Record<IconeLien, ServiceCardIcon> = {
  stripe: 'CreditCard',
  erp: 'Database',
  mail: 'Mail',
  drive: 'FolderOpen',
  agenda: 'CalendarDays',
  site: 'Globe',
  autre: 'ExternalLink',
};

export function OutilsExternes({ organisations }: { organisations: OutilsDUneOrganisation[] }) {
  if (organisations.length === 0) return null;
  return (
    <>
      {organisations.map((o) => (
        <section key={o.tenantId} className="mb-12" aria-label={`Outils de ${o.nom}`}>
          <div className="mb-4">
            <h2 className="text-2xl font-semibold tracking-tight">Outils de {o.nom}</h2>
            <p className="text-sm text-muted-foreground">Les autres applications de votre organisation, réunies ici.</p>
          </div>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {o.liens.map((l) => (
              <ServiceCard key={l.id} name={l.nom} description={l.description ?? new URL(l.url).hostname} url={l.url} icon={ICONE_CARTE[l.icone]} />
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
