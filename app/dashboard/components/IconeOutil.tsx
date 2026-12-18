'use client';

import { useState } from 'react';
import { CalendarDays, CreditCard, Database, ExternalLink, FolderOpen, Globe, Mail, type LucideIcon } from 'lucide-react';

import { cn } from '@/lib/utils';
import { marqueDe } from '@/lib/organisations/marques';

/**
 * L'icône d'un outil de l'organisation (lib/organisations/liens.ts), la MÊME partout dans le Hub : carte du tableau de bord et sélecteur d'apps
 * (Robert, 18/12 : « pas les mêmes icônes de partout […] des icônes SVG de ce vers quoi ça pointe »). Dans l'ordre :
 *   1. la marque reconnue sur l'adresse (Stripe, Infomaniak, Dolibarr, Medusa, Google…), logo SVG sur sa couleur ;
 *   2. l'icône que se donne le site visé (`imageUrl`, lue à la pose du lien) ;
 *   3. l'icône du type d'outil choisi par l'opérateur.
 * Même gabarit que les apps Veridian (AppIdentity) : tuile pleine, coins arrondis, liseré clair.
 */
const ICONES_TYPE: Record<string, LucideIcon> = { stripe: CreditCard, erp: Database, mail: Mail, drive: FolderOpen, agenda: CalendarDays, site: Globe };

const TUILE = {
  sm: 'h-7 w-7 rounded-md',
  md: 'h-11 w-11 rounded-xl',
} as const;

export function IconeOutil({ url, icone, imageUrl = null, size = 'md', className }: { url: string; icone: string; imageUrl?: string | null; size?: keyof typeof TUILE; className?: string }) {
  const [imageCassee, setImageCassee] = useState(false);
  const marque = marqueDe(url);
  const base = cn('flex shrink-0 items-center justify-center overflow-hidden shadow-md shadow-foreground/10 ring-1 ring-black/5 dark:ring-white/15', TUILE[size], className);

  if (marque) {
    return (
      <span className={base} style={{ backgroundColor: `#${marque.hex}` }} title={marque.titre} data-marque={marque.slug} aria-hidden>
        <svg viewBox="0 0 24 24" className="h-[55%] w-[55%]" fill="#fff" xmlns="http://www.w3.org/2000/svg">
          <path d={marque.trace} />
        </svg>
      </span>
    );
  }
  if (imageUrl && !imageCassee) {
    return (
      <span className={cn(base, 'bg-white')} data-marque="site" aria-hidden>
        {/* L'icône vit sur le site visé : ni optimisation Next ni copie chez nous. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={imageUrl} alt="" referrerPolicy="no-referrer" loading="lazy" className="h-[70%] w-[70%] object-contain" onError={() => setImageCassee(true)} />
      </span>
    );
  }
  const Icone = ICONES_TYPE[icone] ?? ExternalLink;
  return (
    <span className={cn(base, 'bg-primary text-primary-foreground')} data-marque="type" aria-hidden>
      <Icone className="h-[50%] w-[50%]" />
    </span>
  );
}

export default IconeOutil;
