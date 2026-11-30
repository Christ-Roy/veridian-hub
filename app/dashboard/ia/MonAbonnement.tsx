// Les messages d'échec du branchement de l'abonnement Claude (moteur `claude-code-abonnement`, docs/MON-IA.md). Le parcours
// lui-même est « Connecter Claude » (ConnecterClaude.tsx, VER-278).

/**
 * La vraie raison d'un échec, jamais un « réessayez » générique (23/11 : l'atelier en panne, Robert recliquait dans le
 * vide). Le code reste affiché pour le support.
 */
export function messageEchec(code: string | undefined, etape: 'debut' | 'code' | 'atelier'): string {
  switch (code) {
    case 'atelier_injoignable':
    case 'atelier_indisponible':
    case 'hors_reseau_atelier':
    case 'binaire_introuvable':
      return "Le service qui relie votre abonnement est indisponible : l'incident est de notre côté. Inutile de recliquer, réessayez plus tard.";
    case 'abonnement_ferme':
    case 'client_refuse':
      return "Le service qui relie votre abonnement n'est pas ouvert pour cet espace : cliquez sur « Connecter Claude ».";
    case 'atelier_coupe':
      return "La connexion de Claude est suspendue pour cet espace. Contactez-nous.";
    case 'capacite_ateliers':
    case 'nomad_injoignable':
    case 'nomad_refuse':
    case 'nomad_non_configure':
    case 'image_inconnue':
    case 'binaire_non_conforme':
      return "Le service qui relie votre abonnement est indisponible : l'incident est de notre côté. Inutile de recliquer, réessayez plus tard.";
    case 'capacite_atteinte':
      return "Claude est déjà connecté par un autre membre de cet espace.";
    case 'trop_de_demandes':
      return 'Trop de tentatives en peu de temps. Patientez quelques minutes.';
    case 'adresse_introuvable':
      return "Anthropic n'a pas proposé de page de connexion. Réessayez dans quelques minutes.";
    case 'atelier_a_renaitre':
      return "Le service qui relie votre abonnement redémarre. Recliquez sur « Connecter Claude » dans une minute.";
    case 'connexion_non_commencee':
      return 'La connexion a expiré (10 minutes). Recommencez depuis « Connecter Claude ».';
    case 'code_invalide':
      return "Ce code n'a pas la forme attendue : copiez-le en entier depuis la page d'Anthropic.";
    case 'connexion_refusee':
      return "Anthropic a refusé ce code (déjà utilisé ou expiré). Recommencez la connexion.";
    default:
      return etape === 'code' ? "Le code n'a pas été accepté. Recommencez la connexion." : "La connexion n'a pas pu démarrer.";
  }
}
