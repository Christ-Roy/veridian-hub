import { Metadata } from 'next';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';

export const metadata: Metadata = {
  // « | Veridian » est ajouté par le gabarit du titre (app/layout.tsx) : l'écrire ici le doublait (06/12).
  title: 'Politique de confidentialité',
  description:
    'Politique de confidentialité de la plateforme Veridian — données collectées, finalités, base légale RGPD, droits utilisateurs, sous-traitants.',
  openGraph: {
    title: 'Politique de Confidentialité | Veridian',
    description:
      'Politique de confidentialité de la plateforme Veridian — RGPD, OAuth Google/Microsoft, sous-traitants.',
  },
  alternates: {
    canonical: 'https://app.veridian.site/privacy',
  },
};

/**
 * POLITIQUE DE CONFIDENTIALITÉ — page dédiée.
 *
 * Conforme RGPD (UE 2016/679) + LIL (Loi Informatique et Libertés FR).
 * URL : https://app.veridian.site/privacy (à utiliser comme "Privacy policy
 * URL" dans Google OAuth Consent Screen + Microsoft Entra Publisher
 * Verification + Stripe Compliance + brand verification).
 *
 * Document scindé de /terms (CGV/CGU) et /legal (mentions légales) à la
 * demande de Robert pour clarté et conformité — l'URL dédiée est exigée
 * par plusieurs plateformes (Google, Stripe, Apple, etc.) qui n'acceptent
 * pas une URL combinée et la jugent comme un signal de sérieux RGPD.
 */
export default function PrivacyPage() {
  const currentYear = new Date().getFullYear();
  const lastUpdated = new Date('2026-12-19').toLocaleDateString('fr-FR');

  return (
    <div className="container max-w-4xl py-12 px-4">
      <div className="space-y-8">
        <div className="text-center space-y-2">
          <h1 className="text-4xl font-bold tracking-tight">
            Politique de Confidentialité
          </h1>
          <p className="text-muted-foreground">
            Dernière mise à jour : {lastUpdated}
          </p>
        </div>

        <Card>
          <CardContent className="pt-6 space-y-8 text-sm leading-relaxed">
            {/* ============================================================ */}
            <section id="responsable">
              <h2 className="text-2xl font-semibold mb-4">
                1. Responsable du traitement
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <p>
                  Le responsable du traitement des données collectées sur la
                  plateforme Veridian est :
                </p>
                <ul className="list-none pl-4 space-y-1">
                  <li>
                    <strong>Veridian</strong> (Entreprise individuelle)
                  </li>
                  <li>SIREN : 980 837 660</li>
                  <li>SIRET : 980 837 660 00029</li>
                  <li>Adresse : 20 route de Brindas, 69630 Chaponost, France</li>
                  <li>
                    Contact :{' '}
                    <a
                      href="mailto:robert.brunon@veridian.site"
                      className="text-primary underline"
                    >
                      robert.brunon@veridian.site
                    </a>
                  </li>
                </ul>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="donnees-collectees">
              <h2 className="text-2xl font-semibold mb-4">
                2. Données collectées
              </h2>
              <div className="space-y-4 text-muted-foreground">
                <div>
                  <h3 className="font-semibold mb-2 text-foreground">
                    2.1. Données fournies par l'utilisateur
                  </h3>
                  <ul className="list-disc pl-6 space-y-1">
                    <li>
                      Email professionnel (création de compte, communications
                      transactionnelles)
                    </li>
                    <li>
                      Nom et prénom (affichage dans le tableau de bord et les
                      emails)
                    </li>
                    <li>
                      Mot de passe (hashé via bcrypt, jamais stocké en clair —
                      uniquement si signup par email/mot de passe)
                    </li>
                    <li>
                      Informations de paiement (traitées exclusivement par
                      Stripe, jamais stockées sur nos serveurs)
                    </li>
                  </ul>
                </div>

                <div>
                  <h3 className="font-semibold mb-2 text-foreground">
                    2.2. Connexion avec Google ou Microsoft
                  </h3>
                  <p>
                    Lorsque vous vous connectez à Veridian avec votre compte
                    Google ou Microsoft, nous recevons uniquement votre{' '}
                    <strong>adresse email vérifiée</strong>, votre{' '}
                    <strong>nom</strong> et l&apos;<strong>identifiant
                    unique</strong> de votre compte (portées{' '}
                    <code>openid email profile</code>), pour vous reconnaître
                    aux connexions suivantes. Aucun jeton d&apos;accès de cette
                    connexion n&apos;est conservé.
                  </p>
                </div>

                <div id="services-relies">
                  <h3 className="font-semibold mb-2 text-foreground">
                    2.3. Services Google et Microsoft que vous reliez
                  </h3>
                  <p>
                    Si, et seulement si, vous (ou l&apos;administrateur de votre
                    organisation) reliez un service à Veridian, nous accédons
                    aux données de ce service pour les fonctions que vous avez
                    choisies, et à rien d&apos;autre :
                  </p>
                  <ul className="list-disc pl-6 space-y-1 mt-2">
                    <li>
                      <strong>Gmail</strong> (<code>gmail.readonly</code>,{' '}
                      <code>gmail.send</code>) et{' '}
                      <strong>Outlook</strong> (<code>Mail.Read</code>,{' '}
                      <code>Mail.ReadWrite</code>, <code>Mail.Send</code>) :
                      afficher vos emails dans
                      l&apos;application (CRM, boîte de réception) et envoyer
                      les emails que vous écrivez depuis Veridian, en votre nom.
                    </li>
                    <li>
                      <strong>Google Agenda</strong> (
                      <code>calendar.events.readonly</code>) et{' '}
                      <strong>Calendrier Outlook</strong> (
                      <code>Calendars.ReadWrite</code>) : afficher vos
                      événements à côté de vos contacts, et créer ceux que vous
                      planifiez depuis Veridian (Outlook seulement).
                    </li>
                    <li>
                      <strong>Contacts Google</strong> (
                      <code>contacts.readonly</code>) et{' '}
                      <strong>Contacts Outlook</strong> (<code>Contacts.Read</code>) :
                      rapprocher vos
                      contacts de ceux du CRM.
                    </li>
                    <li>
                      <strong>Google Drive</strong> (<code>drive.file</code>) :
                      uniquement les fichiers que vous ouvrez ou créez avec
                      Veridian ; <strong>OneDrive</strong> (<code>Files.Read</code>) :
                      lire les fichiers qu&apos;une fonction vous propose
                      d&apos;ouvrir.
                    </li>
                  </ul>
                  <p className="mt-2">
                    Les jetons d&apos;accès de ces services sont{' '}
                    <strong>chiffrés au repos</strong> (AES-256-GCM, clé gardée
                    hors de la base de données), ne sont jamais journalisés et
                    ne sont jamais transmis à votre navigateur. Le contenu de vos
                    emails, événements et contacts est lu au moment où vous
                    l&apos;affichez ; il n&apos;est ni vendu, ni utilisé pour de
                    la publicité, ni utilisé pour entraîner un modèle
                    d&apos;intelligence artificielle. Aucune personne de Veridian
                    ne le lit, sauf avec votre accord explicite pour un message
                    précis, pour une raison de sécurité (enquête sur un abus) ou
                    pour respecter la loi.
                  </p>
                  <p className="mt-2">
                    Vous pouvez couper ces accès à tout moment (section{' '}
                    <a href="#supprimer" className="text-primary underline">
                      Supprimer vos données
                    </a>
                    ).
                  </p>
                </div>

                <div id="limited-use" className="rounded-md border p-4">
                  <h3 className="font-semibold mb-2 text-foreground">
                    Utilisation limitée des données Google (Limited Use)
                  </h3>
                  <p lang="en">
                    Veridian&apos;s use and transfer to any other app of
                    information received from Google APIs will adhere to the{' '}
                    <a
                      href="https://developers.google.com/terms/api-services-user-data-policy"
                      className="text-primary underline"
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      Google API Services User Data Policy
                    </a>
                    , including the Limited Use requirements.
                  </p>
                  <p className="mt-2">
                    En français : l&apos;utilisation et le transfert vers toute
                    autre application, par Veridian, des informations reçues des
                    API Google respectent la{' '}
                    <a
                      href="https://developers.google.com/terms/api-services-user-data-policy"
                      className="text-primary underline"
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      Règle sur les données utilisateur des services d&apos;API
                      Google
                    </a>
                    , y compris les exigences d&apos;utilisation limitée. Ces
                    données ne servent qu&apos;à fournir les fonctions visibles
                    que vous utilisez ; elles ne sont transférées à un tiers que
                    pour ces fonctions, pour la sécurité ou la loi, ou lors
                    d&apos;une fusion ou acquisition avec votre accord ; elles ne
                    servent jamais à la publicité ni à entraîner des modèles
                    d&apos;intelligence artificielle généralistes.
                  </p>
                </div>

                <div>
                  <h3 className="font-semibold mb-2 text-foreground">
                    2.4. Données collectées automatiquement
                  </h3>
                  <ul className="list-disc pl-6 space-y-1">
                    <li>
                      Adresse IP (logs sécurité, anti-abuse, audit)
                    </li>
                    <li>
                      Horodatage des connexions et actions sensibles (audit
                      forensics)
                    </li>
                    <li>
                      User-Agent du navigateur (compatibilité et stats
                      anonymisées)
                    </li>
                    <li>
                      Cookies de session strictement nécessaires (Auth.js JWT,
                      un an, prolongée à chaque visite)
                    </li>
                  </ul>
                </div>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="finalites">
              <h2 className="text-2xl font-semibold mb-4">
                3. Finalités du traitement
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <p>Vos données sont traitées exclusivement pour :</p>
                <ul className="list-disc pl-6 space-y-1">
                  <li>
                    Créer et gérer votre compte Veridian (identification,
                    authentification, récupération de mot de passe)
                  </li>
                  <li>
                    Fournir les services SaaS souscrits (Notifuse, Prospection,
                    Analytics, CMS, et leurs intégrations)
                  </li>
                  <li>
                    Traiter les paiements et facturations (via Stripe
                    uniquement)
                  </li>
                  <li>
                    Envoyer les emails transactionnels (vérification, magic
                    link, notifications produit) — JAMAIS de marketing sans
                    consentement explicite séparé
                  </li>
                  <li>
                    Sécuriser la plateforme (détection d'abus, audit forensics,
                    rate-limiting)
                  </li>
                  <li>
                    Respecter nos obligations légales (comptabilité,
                    réquisitions judiciaires)
                  </li>
                </ul>
                <p className="mt-2">
                  <strong>
                    Vos données ne sont JAMAIS revendues, JAMAIS partagées avec
                    des tiers à des fins publicitaires.
                  </strong>
                </p>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="base-legale">
              <h2 className="text-2xl font-semibold mb-4">
                4. Base légale (RGPD article 6)
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <ul className="list-disc pl-6 space-y-2">
                  <li>
                    <strong>Exécution du contrat</strong> (art. 6.1.b) :
                    fourniture des services SaaS souscrits, gestion de votre
                    compte, traitement des paiements
                  </li>
                  <li>
                    <strong>Consentement</strong> (art. 6.1.a) : signup OAuth
                    Google/Microsoft (vous autorisez explicitement le partage
                    de votre profil), envoi d'emails marketing optionnels
                  </li>
                  <li>
                    <strong>Intérêt légitime</strong> (art. 6.1.f) : sécurité de
                    la plateforme (logs, audit, anti-abuse), amélioration des
                    services
                  </li>
                  <li>
                    <strong>Obligation légale</strong> (art. 6.1.c) :
                    conservation des données de facturation (10 ans, Code de
                    commerce art. L123-22), réponse aux réquisitions judiciaires
                  </li>
                </ul>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="duree-conservation">
              <h2 className="text-2xl font-semibold mb-4">
                5. Durée de conservation
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <ul className="list-disc pl-6 space-y-1">
                  <li>
                    <strong>Compte utilisateur actif</strong> : tant que le
                    compte existe
                  </li>
                  <li>
                    <strong>Compte supprimé</strong> : suppression effective
                    sous 30 jours (sauf données conservées pour obligations
                    légales)
                  </li>
                  <li>
                    <strong>Données de facturation</strong> : 10 ans (Code de
                    commerce)
                  </li>
                  <li>
                    <strong>Logs de connexion</strong> : 12 mois (LCEN art.
                    L34-1 du Code des postes et communications électroniques)
                  </li>
                  <li>
                    <strong>Logs d'audit (actions admin)</strong> : 36 mois
                  </li>
                  <li>
                    <strong>Cookies session</strong> : 90 jours maximum
                  </li>
                </ul>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="supprimer">
              <h2 className="text-2xl font-semibold mb-4">
                Supprimer vos données et révoquer l&apos;accès
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <ul className="list-disc pl-6 space-y-1">
                  <li>
                    <strong>Supprimer votre compte</strong> : connectez-vous,
                    puis{' '}
                    <Link href="/dashboard/settings#supprimer" className="text-primary underline">
                      Paramètres, Zone de danger, « Supprimer mon compte »
                    </Link>
                    . Votre compte, vos organisations et leurs données dans les
                    applications Veridian sont supprimés, et chaque accès que
                    vous avez donné (Google, Microsoft, Gmail, services reliés)
                    est révoqué auprès du service, immédiatement.
                  </li>
                  <li>
                    <strong>Couper un seul accès</strong> : Paramètres
                    (méthodes de connexion, envoi Gmail), ou directement depuis{' '}
                    <a href="https://myaccount.google.com/permissions" className="text-primary underline" target="_blank" rel="noopener noreferrer">
                      votre compte Google
                    </a>{' '}
                    ou{' '}
                    <a href="https://myapps.microsoft.com" className="text-primary underline" target="_blank" rel="noopener noreferrer">
                      votre compte Microsoft
                    </a>
                    . Veridian cesse alors d&apos;y accéder.
                  </li>
                  <li>
                    <strong>Sans accès à votre compte</strong> : écrivez à{' '}
                    <a href="mailto:contact@veridian.site" className="text-primary underline">
                      contact@veridian.site
                    </a>{' '}
                    depuis l&apos;adresse du compte ; nous supprimons sous 30
                    jours au plus et vous le confirmons.
                  </li>
                </ul>
                <p>
                  Les jetons d&apos;accès sont effacés à la suppression. Les
                  journaux techniques (sans contenu de vos emails) disparaissent
                  au terme de leur durée de conservation, et les factures sont
                  gardées le temps exigé par la loi.
                </p>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="droits">
              <h2 className="text-2xl font-semibold mb-4">
                6. Vos droits (RGPD)
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <p>Conformément au RGPD, vous disposez des droits suivants :</p>
                <ul className="list-disc pl-6 space-y-1">
                  <li>
                    <strong>Droit d'accès</strong> (art. 15) : obtenir copie de
                    toutes les données vous concernant
                  </li>
                  <li>
                    <strong>Droit de rectification</strong> (art. 16) : corriger
                    une donnée inexacte
                  </li>
                  <li>
                    <strong>Droit à l'effacement</strong> (art. 17, "droit à
                    l'oubli") : supprimer votre compte et vos données
                  </li>
                  <li>
                    <strong>Droit à la portabilité</strong> (art. 20) : récupérer
                    vos données dans un format machine-readable (JSON)
                  </li>
                  <li>
                    <strong>Droit d'opposition</strong> (art. 21) : refuser un
                    traitement basé sur l'intérêt légitime
                  </li>
                  <li>
                    <strong>Droit à la limitation</strong> (art. 18)
                  </li>
                  <li>
                    <strong>Droit de retirer votre consentement</strong> à tout
                    moment (sans effet rétroactif)
                  </li>
                  <li>
                    <strong>Droit d'introduire une réclamation auprès de la
                    CNIL</strong>{' '}
                    (
                    <a
                      href="https://www.cnil.fr/fr/plaintes"
                      className="text-primary underline"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      cnil.fr/fr/plaintes
                    </a>
                    )
                  </li>
                </ul>
                <p className="mt-3">
                  Pour exercer ces droits, contactez-nous à :{' '}
                  <a
                    href="mailto:robert.brunon@veridian.site"
                    className="text-primary underline"
                  >
                    robert.brunon@veridian.site
                  </a>
                  . Réponse sous 30 jours maximum.
                </p>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="sous-traitants">
              <h2 className="text-2xl font-semibold mb-4">
                7. Sous-traitants
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <p>
                  Veridian fait appel aux sous-traitants suivants pour fournir
                  ses services. Chaque sous-traitant est lié par un accord de
                  traitement de données (DPA) conforme RGPD.
                </p>
                <ul className="list-disc pl-6 space-y-2 mt-2">
                  <li>
                    <strong>Stripe Payments Europe Ltd</strong> (Irlande) —
                    traitement des paiements. Certifié PCI-DSS Level 1. DPA :
                    stripe.com/legal/dpa
                  </li>
                  <li>
                    <strong>Google LLC</strong> (USA) — authentification OAuth
                    Google. Clauses Contractuelles Types UE + EU-US Data
                    Privacy Framework
                  </li>
                  <li>
                    <strong>Microsoft Corporation</strong> (USA) —
                    authentification OAuth Microsoft Entra. Clauses
                    Contractuelles Types UE + EU-US Data Privacy Framework
                  </li>
                  <li>
                    <strong>Cloudflare, Inc.</strong> (USA) — protection DDoS,
                    DNS, CDN. Clauses Contractuelles Types UE
                  </li>
                  <li>
                    <strong>OVH SAS</strong> (France) — hébergement des serveurs
                    de production (datacenter UE)
                  </li>
                  <li>
                    <strong>Notifuse</strong> (auto-hébergé chez OVH) — envoi
                    d'emails transactionnels (fork open source)
                  </li>
                </ul>
                <p className="mt-3">
                  Tous les sous-traitants sont soit situés dans l'Union
                  Européenne, soit liés par des Clauses Contractuelles Types
                  approuvées par la Commission Européenne pour garantir un
                  niveau de protection adéquat.
                </p>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="transferts">
              <h2 className="text-2xl font-semibold mb-4">
                8. Transferts hors UE
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <p>
                  Certaines données peuvent être transférées vers les
                  États-Unis dans le cadre de l'authentification OAuth (Google,
                  Microsoft) ou de la protection DDoS (Cloudflare). Ces
                  transferts sont encadrés par :
                </p>
                <ul className="list-disc pl-6 space-y-1 mt-2">
                  <li>
                    Les <strong>Clauses Contractuelles Types</strong> (CCT)
                    approuvées par la Commission Européenne (décision
                    2021/914/UE)
                  </li>
                  <li>
                    Le <strong>EU-US Data Privacy Framework</strong> (adéquation
                    Commission Européenne du 10 juillet 2023) pour les
                    sous-traitants américains certifiés (Google, Microsoft,
                    Cloudflare)
                  </li>
                </ul>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            {/* 06/12 : exigé pour publier l'app Veridian dans l'annuaire de ChatGPT (et pour tout assistant connecté par MCP). */}
            <section id="assistants-ia">
              <h2 className="text-2xl font-semibold mb-4">
                8 bis. Assistants IA connectés (ChatGPT, Claude et autres)
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <p>
                  Vous pouvez relier votre assistant IA (par exemple ChatGPT d'OpenAI, Claude d'Anthropic, Cursor) à votre compte
                  Veridian par notre connecteur MCP, à l'adresse <code>https://app.veridian.site/api/mcp</code>. Ce lien ne s'établit
                  qu'après votre accord explicite, donné sur un écran de consentement de Veridian (OAuth 2.1 avec PKCE).
                </p>
                <ul className="list-disc pl-6 space-y-1 mt-2">
                  <li>
                    <strong>Ce que l'assistant reçoit :</strong> uniquement le résultat des outils qu'il appelle à votre demande
                    (par exemple la liste de vos contacts du CRM, les statistiques de vos sites). Veridian n'envoie rien de lui-même.
                  </li>
                  <li>
                    <strong>Ce qu'il peut faire :</strong> lire vos données dans les apps Veridian ouvertes à votre compte, et, pour
                    une modification, seulement les actions que vous demandez ; les outils qui modifient des données sont déclarés
                    comme tels à l'assistant.
                  </li>
                  <li>
                    <strong>Ce que Veridian garde :</strong> le nom de l'outil appelé, sa taille et l'heure, pour la sécurité et le
                    diagnostic. Jamais le contenu des échanges avec votre assistant, jamais votre mot de passe.
                  </li>
                  <li>
                    <strong>Le fournisseur de l'assistant</strong> (OpenAI, Anthropic…) traite ce qu'il reçoit selon sa propre politique
                    de confidentialité, en qualité de responsable de traitement distinct. Veridian ne vend ni ne partage vos données à
                    des fins publicitaires.
                  </li>
                  <li>
                    <strong>Révoquer :</strong> vous coupez un assistant à tout moment depuis{' '}
                    <Link href="/dashboard/ia" className="underline">Assistants IA</Link>, ou depuis les réglages de l'assistant ;
                    l'accès cesse aussitôt.
                  </li>
                </ul>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="securite">
              <h2 className="text-2xl font-semibold mb-4">9. Sécurité</h2>
              <div className="space-y-2 text-muted-foreground">
                <p>
                  Veridian met en œuvre des mesures de sécurité techniques et
                  organisationnelles appropriées pour protéger vos données :
                </p>
                <ul className="list-disc pl-6 space-y-1">
                  <li>
                    Chiffrement TLS 1.3 de toutes les communications
                    (HSTS forcé 6 mois)
                  </li>
                  <li>
                    Chiffrement des mots de passe (bcrypt cost 12, jamais en
                    clair)
                  </li>
                  <li>
                    Authentification à 2 facteurs optionnelle (code email,
                    durée 10 min)
                  </li>
                  <li>
                    Headers HTTP de sécurité (CSP, X-Frame-Options, Referrer
                    Policy strict-origin)
                  </li>
                  <li>
                    Audit de sécurité automatisé en CI (CVE, secrets, OWASP
                    Top 10)
                  </li>
                  <li>
                    Rate-limiting sur les routes d'authentification et
                    d'inscription (anti brute-force)
                  </li>
                  <li>
                    Backup quotidien chiffré des bases de données
                  </li>
                  <li>
                    Logs d'audit immutables des actions sensibles (création de
                    compte, modification de permissions, paiements)
                  </li>
                </ul>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="cookies">
              <h2 className="text-2xl font-semibold mb-4">10. Cookies</h2>
              <div className="space-y-2 text-muted-foreground">
                <p>
                  Veridian utilise uniquement des cookies <strong>strictement
                  nécessaires</strong> au fonctionnement du service. Aucun
                  cookie de tracking publicitaire, aucun cookie tiers à des
                  fins marketing.
                </p>
                <ul className="list-disc pl-6 space-y-1 mt-2">
                  <li>
                    <code>authjs.session-token</code> : cookie de session
                    (HTTPOnly, Secure, SameSite=Lax, 90 jours)
                  </li>
                  <li>
                    <code>authjs.csrf-token</code> : protection CSRF (HTTPOnly,
                    Secure)
                  </li>
                  <li>
                    <code>authjs.callback-url</code> : URL de redirection
                    post-login (HTTPOnly)
                  </li>
                </ul>
                <p className="mt-2">
                  Aucun bandeau cookies n'est requis car nous n'utilisons aucun
                  cookie soumis au consentement (RGPD art. 7 + Délibération CNIL
                  2020-091).
                </p>
              </div>
            </section>

            <hr />

            {/* ============================================================ */}
            <section id="modifications">
              <h2 className="text-2xl font-semibold mb-4">
                11. Modifications de la politique
              </h2>
              <div className="space-y-2 text-muted-foreground">
                <p>
                  Cette politique peut être mise à jour pour refléter des
                  évolutions légales ou des changements dans nos services. La
                  date de "Dernière mise à jour" en haut de page indique la
                  version courante. Les modifications substantielles vous
                  seront notifiées par email avant prise d'effet.
                </p>
              </div>
            </section>

            {/* Footer */}
            <div className="pt-6 text-center text-muted-foreground text-xs space-y-2">
              <p>
                Pages associées :{' '}
                <Link href="/terms" className="text-primary underline">
                  Conditions d'utilisation
                </Link>
                {' · '}
                <Link href="/legal" className="text-primary underline">
                  Mentions légales
                </Link>
              </p>
              <p>© {currentYear} Veridian — Tous droits réservés</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
