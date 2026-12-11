#!/usr/bin/env bash
# Preuve du coffre (VER-284) : un dump de la base du Hub ne livre aucun secret client avec ce qui reste sur nos serveurs.
#
# Usage :
#   scripts/preuve-coffre-dump.sh [dump.sql]
#     Sans fichier : dump du schéma hub_app de la base, par pg_dump, dans un dossier privé (0700), effacé ensuite.
#     L'URL de la base vient de HUB_DB_URL : elle n'est jamais affichée.
# Clés (jamais affichées) : VAULT_ENC_KEY_ANCIENNE (si on la garde le temps de la bascule), AUTH_SECRET.
#
# Sorties : 0 = 0 secret déchiffrable ; 1 = au moins un déchiffrable (épreuve rouge : à traiter avant la bascule) ;
#           2 = non abouti (pas de dump, pas de clé, canari KO). Un 2 n'est jamais lu comme un 0.
set -uo pipefail

ici="$(cd "$(dirname "$0")" && pwd)"
dump="${1:-}"
tmp=""

nettoyer() {
  if [ -n "$tmp" ] && [ -f "$tmp" ]; then
    rm -f -- "$tmp"
  fi
}
trap nettoyer EXIT

if [ -z "$dump" ]; then
  if [ -z "${HUB_DB_URL:-}" ]; then
    echo "non abouti : ni fichier de dump, ni HUB_DB_URL" >&2
    exit 2
  fi
  if ! command -v pg_dump >/dev/null 2>&1; then
    echo "non abouti : pg_dump absent" >&2
    exit 2
  fi
  dossier="$HOME/.cache/preuve-coffre"
  mkdir -p -- "$dossier" && chmod 700 -- "$dossier"
  tmp="$dossier/dump-$$.sql"
  if ! pg_dump --data-only --schema=hub_app --no-owner --dbname="$HUB_DB_URL" >"$tmp" 2>/dev/null; then
    echo "non abouti : pg_dump a échoué" >&2
    exit 2
  fi
  dump="$tmp"
fi

node "$ici/preuve-coffre-dump.mjs" "$dump"
exit $?
