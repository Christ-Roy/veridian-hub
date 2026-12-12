#!/usr/bin/env bash
# Une seule version de Node : celle de l'image de prod (Dockerfile, `FROM node:<majeure>`), jamais écrite en dur ici.
# La CI (`node-version:` des workflows) et le Node qui joue le pre-push doivent avoir la même majeure.
# Pourquoi (12/12) : la CI tournait en Node 20, l'image en Node 22 ; les tests du coffre (node:sqlite, Node ≥ 22.5) passaient
# en local et cassaient en CI seulement, après le push.
# Sorties : 0 = aligné ; 1 = écart (dit lequel) ; 2 = non abouti (Dockerfile illisible).
set -uo pipefail
racine="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
image=$(grep -m1 -oE '^FROM[[:space:]]+node:[0-9]+' "$racine/Dockerfile" 2>/dev/null | grep -oE '[0-9]+$')
if [ -z "$image" ]; then
  echo "check-node-version — NON ABOUTI : aucune ligne « FROM node:<majeure> » dans Dockerfile" >&2
  exit 2
fi
ecart=0
while IFS= read -r ligne; do
  fichier=${ligne%%:*}
  v=$(printf '%s' "$ligne" | grep -oE 'node-version:[[:space:]]*["'"'"']?[0-9]+' | grep -oE '[0-9]+$')
  if [ -n "$v" ] && [ "$v" != "$image" ]; then
    echo "✗ ${fichier#$racine/} : node-version $v, l'image de prod est en Node $image" >&2
    ecart=1
  fi
done < <(grep -Hn 'node-version:' "$racine"/.github/workflows/*.yml 2>/dev/null)
local_maj=$(node --version 2>/dev/null | grep -oE '^v[0-9]+' | tr -d v)
if [ -z "$local_maj" ]; then
  echo "check-node-version — NON ABOUTI : node introuvable sur cette machine" >&2
  exit 2
fi
if [ "$local_maj" != "$image" ]; then
  echo "✗ Node local v$local_maj : le pre-push doit tourner sous la majeure de l'image (Node $image)" >&2
  ecart=1
fi
[ "$ecart" = 0 ] && echo "✓ Node $image partout (image, CI, pre-push)"
exit "$ecart"
