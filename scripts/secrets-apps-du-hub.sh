# shellcheck shell=bash
# Secrets de signature Hub → app pour la batterie (sourcé par test-systeme-sso.sh et batterie-lourd.sh).
# Parente (12/12, VER-283) : la super-clé ne vit plus dans ~/credentials, seulement dans les Variables du Hub et des apps.
# La batterie EST le signataire du Hub (lib/signature-app.ts) : elle lit ces secrets dans la Variable du Hub, au moment du
# passage, en mémoire, jamais écrits ni affichés. Un nom déjà posé dans l'environnement (ou le coffre) garde la priorité.
# Format : NOM_DANS_LA_BATTERIE:chemin:CLE_DANS_LA_VARIABLE
_SECRETS_HUB=(
  "CRM_HUB_API_SECRET_PROD:nomad/jobs/hub/stack:CRM_HUB_API_SECRET"
  "NOTIFUSE_HUB_API_SECRET:nomad/jobs/hub:NOTIFUSE_HUB_API_SECRET"
  "ACADEMY_HUB_API_SECRET:nomad/jobs/hub:ACADEMY_HUB_API_SECRET"
  "ANALYTICS_HUB_API_SECRET:nomad/jobs/hub:ANALYTICS_HUB_API_SECRET"
  "PROSPECTION_HUB_API_SECRET:nomad/jobs/hub:PROSPECTION_HUB_API_SECRET"
  "BUILDER_HUB_API_SECRET:nomad/jobs/hub:BUILDER_HUB_API_SECRET"
)

_lire_secret_hub() {
  # Sortie capturée par l'appelant dans une variable, jamais affichée.
  nomad-v var hub get -item "$2" "$1" 2>/dev/null
}

secrets_apps_du_hub() {
  local ligne nom chemin cle valeur
  for ligne in "${_SECRETS_HUB[@]}"; do
    IFS=: read -r nom chemin cle <<<"$ligne"
    [ -n "${!nom:-}" ] && continue
    valeur="$(_lire_secret_hub "$chemin" "$cle")" || valeur=""
    if [ -z "$valeur" ]; then
      # Jeton var-hub (24 h) expiré : réémis sans demander (Robert, 27/11), puis une seconde lecture.
      nomad-v acl mint var-hub >/dev/null 2>&1 || true
      valeur="$(_lire_secret_hub "$chemin" "$cle")" || valeur=""
    fi
    [ -n "$valeur" ] && export "$nom=$valeur"
  done
  unset valeur
}

secrets_apps_du_hub
