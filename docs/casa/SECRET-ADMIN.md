# Clé statique `x-admin-secret` : justification et bornes (CASA 2.3.3, preuve B13)

État au 2026-12-19, lot A de VER-298.

## Ce qui est gardé et pourquoi

La clé `ADMIN_SECRET` (`x-admin-secret`) reste acceptée sur les routes `app/api/admin/**`. Justification :

- **Héritage au sens du test** : non, elle n'est pas un vestige. Elle est le seul accès des outils de flotte : la CLI `hub` (`cli/hub`), la batterie d'essais (`scripts/batterie-lourd.sh`) et `scripts/admin.sh`. Ces outils tournent sur le bastion, sans navigateur ni personne devant l'écran.
- **Remplacement écarté** : une session humaine ou un jeton à durée courte casserait `hub doctor`, la batterie et les tâches planifiées. Aucun remplacement n'est livré dans ce lot.
- **Ce qui la borne** : la clé ne passe que depuis les adresses de la flotte, elle est journalisée à chaque usage, et elle a une procédure de rotation (ci-dessous).

## Bornes en vigueur (`lib/admin/authenticate.ts`, `lib/admin/secret-bornes.ts`)

1. **Adresse** : l'adresse cliente est lue par `ipClient` (`lib/auth/ip-client.ts`). Traefik efface l'en-tête `X-Forwarded-For` d'un pair hors de ses `trustedIPs` et y ajoute l'adresse du pair TCP. L'en-tête n'est donc pas falsifiable par un appelant direct. Seule l'avant-dernière entrée est lue, quand le pair est un tunnel local ou Cloudflare.
2. **Liste** : variable `ADMIN_IP_AUTORISEES` (job Nomad, facultative). Format : adresses IPv4 ou IPv6 exactes, et plages CIDR IPv4, séparées par des virgules. Exemple de format seulement : `203.0.113.10,198.51.100.0/24`. Le tailnet `100.64.0.0/10` passe toujours.
   - Variable absente ou vide : pas de borne, comportement d'avant. Un avertissement `[admin-secret][avertissement]` est journalisé une fois par processus.
   - Entrée illisible : ignorée, elle n'ouvre rien.
   - Adresse hors liste : la clé est refusée. La requête retombe sur la session, donc 401 sans session.
3. **Journal** : chaque usage accepté ou refusé pour adresse produit une ligne `[admin-secret]` avec le chemin et l'adresse. La clé n'est jamais journalisée. Les routes qui écrivent dans `audit_log` gardent leur acteur `token:ADMIN_SECRET`.

## Rotation (procédure)

Fréquence : à chaque départ d'une personne ayant lu le coffre, et au moins une fois par an. Déclenchement immédiat si la clé est suspectée compromise (ligne `[admin-secret]` d'une adresse inconnue).

1. Générer la nouvelle valeur sur le bastion, sans l'afficher ni la passer en argument : la déposer directement dans le coffre `ops` (variable `ADMIN_SECRET`, environnement prod ou staging).
2. Poser la nouvelle valeur dans le job `nomad/jobs/hub` (`nomad-v var hub fusionner`, JSON en entrée), puis redémarrer le Hub en roulant (`scripts/redemarrer-roulant.sh`).
3. Mettre à jour l'environnement de la CLI sur le bastion depuis le coffre (`ADMIN_SECRET` ou `ADMIN_SECRET_STAGING`).
4. Vérifier : `hub doctor --env prod` doit rendre `auth admin : HTTP 200`. Puis `hub audit` ou la ligne `[admin-secret]` du journal doit montrer l'usage avec la nouvelle clé.
5. Consigner la date de rotation dans la fiche CRM de la décision.

Limite connue : pendant l'étape 2, la CLI échoue quelques secondes entre le redémarrage des deux copies. Une double clé (`_SECOND`, comme le renouvellement des secrets d'app) n'est pas livrée pour `ADMIN_SECRET` : à faire si la fenêtre devient gênante.
