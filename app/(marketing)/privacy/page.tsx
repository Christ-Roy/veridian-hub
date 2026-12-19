import { permanentRedirect } from 'next/navigation';

/**
 * Une seule politique de confidentialité pour Veridian (VER-296, vérification Google) : celle de la page d'accueil déposée,
 * https://veridian.site/confidentialite (dépôt de la vitrine, app/(marketing)/confidentialite). Elle couvre le site ET la plateforme :
 * données Google et Microsoft, clause Limited Use, suppression du compte (#supprimer). Les anciens liens vers /privacy y arrivent (308).
 */
export default function PrivacyPage(): never {
  permanentRedirect('https://veridian.site/confidentialite');
}
