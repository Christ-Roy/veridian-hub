# Organisation as code, toutes apps

Robert, 15/12/2026 : « le CLI ou des templates as code doivent nous permettre de configurer chaque organisation ou tenant […] c'est
censé être à peu près la même chose pour les autres apps ». Un fichier par client, rejouable, appliqué par le Hub, qui crée les
identités puis passe la section de chaque app à la commande d'administration de cette app.

```bash
hub appliquer <client>/organisation.yaml --a-blanc   # le plan : rien n'est écrit, chaque app reçoit --a-blanc
hub appliquer <client>/organisation.yaml             # l'applique ; rejouable à volonté
```

Le fichier d'un vrai client vit dans **son dossier** (il porte des adresses réelles), jamais dans un dépôt. Modèle :
`exemples/organisation.exemple.yaml`. YAML (PyYAML) ou JSON.

| Clé | Effet | Par |
|---|---|---|
| `nom`, `responsable` (`email`, `nom`) | compte du responsable et organisation, créés ou retrouvés | Hub, `POST /api/admin/users/create` (`organisation: true`) |
| `tenant` | organisation déjà connue | — |
| `type`, `marque` (`primaire`, `accent` en `#RRGGBB`) | type et couleurs de l'organisation | Hub, `PUT /api/admin/organisations/<id>` |
| `apps` | une clé par app cochée (academy, notifuse, prospection, analytics, crm, cms, builder) ; la liste des clés devient les modules de l'organisation | Hub |
| `apps.<app>` (section) | passée telle quelle, avec `nom`, `responsable`, `tenant` et `apps`, à `<app>-admin appliquer` | l'app ; absente : `en_attente` |
| `membres[]` (`email`, `role` member ou admin) | pré-inscrits (sans compte) ou rattachés | Hub, `POST /api/admin/organisations/<id>/membres` |

Le fichier se valide **entier avant le premier appel** : une clé inconnue, une adresse fausse ou une app inconnue le refusent (sortie 1),
rien n'est fait à moitié. Chaque étape rend `fait`, `deja`, `a_faire` (à blanc), `en_attente` (l'app n'a pas encore son
`appliquer`, ou la personne n'est pas entrée) ou `echec`. Sorties : 0 tout fait, 1 en partie ou refusé, 2 erreur.

`<app>-admin` se trouve dans le `PATH`, sinon dans le dépôt voisin `veridian-<app>/cli/<app>-admin`. Prêtes au 15/12/2026 : Academy.
