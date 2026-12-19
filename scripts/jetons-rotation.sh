#!/usr/bin/env bash
# Rotation du trousseau JETONS_CLES (VER-290, docs/JETONS-AU-REPOS.md, « Rotation »). Aucune valeur n'est affichée ni passée en argument :
# l'ancienne est lue par `nomad var get -item`, la neuve fabriquée en mémoire, le tout réécrit par `nomad-v var <jeu> fusionner` (stdin).
#
#   scripts/jetons-rotation.sh <hub|hub-staging> ajouter <id>   clé neuve EN TÊTE (elle chiffre ; les autres déchiffrent encore)
#   scripts/jetons-rotation.sh <hub|hub-staging> retirer <id>   retire une ancienne clé ; refuse la clé en tête et la dernière
#   scripts/jetons-rotation.sh <hub|hub-staging> lister         identifiants des clés, dans l'ordre (la première chiffre)
#
# Entre les deux : scripts/redemarrer-roulant.sh, puis `hub jetons tourner` et `hub jetons etat` sans plus rien sous l'ancienne clé.
# Sortie : 0 fait, 1 refusé (forme, clé absente ou en tête), 2 non abouti (jeton Nomad, lecture impossible).
set -euo pipefail
jeu="${1:-}"; action="${2:-}"; id="${3:-}"
[[ "$jeu" =~ ^(hub|hub-staging)$ ]] || { echo "usage : $0 <hub|hub-staging> <ajouter|retirer|lister> [id]" >&2; exit 1; }
chemin="nomad/jobs/$jeu"
[[ -f "$HOME/credentials/nomad-var-$jeu.env" ]] || nomad-v acl mint "var-$jeu" >/dev/null 2>&1 || { echo "NON ABOUTI : jeton var-$jeu" >&2; exit 2; }
set -a; source "$HOME/credentials/nomad-bastion.env"; source "$HOME/credentials/nomad-var-$jeu.env"; set +a
export NOMAD_TOKEN="$NOMAD_VAR_TOKEN"

if ! ancien="$(nomad var get -item JETONS_CLES "$chemin" 2>/dev/null)"; then
  nomad-v acl mint "var-$jeu" >/dev/null 2>&1 && set -a && source "$HOME/credentials/nomad-var-$jeu.env" && set +a && export NOMAD_TOKEN="$NOMAD_VAR_TOKEN"
  ancien="$(nomad var get -item JETONS_CLES "$chemin" 2>/dev/null)" || { echo "NON ABOUTI : lecture de JETONS_CLES dans $chemin" >&2; exit 2; }
fi

neuf="$(ANCIEN="$ancien" ACTION="$action" ID="$id" python3 -I - <<'PY'
import os, re, secrets, base64, sys
ancien = [e.strip() for e in os.environ["ANCIEN"].split(",") if e.strip()]
ids = [e.split(":", 1)[0] for e in ancien]
action, ident = os.environ["ACTION"], os.environ["ID"]
def refus(m):
    print(m, file=sys.stderr); sys.exit(1)
if action == "lister":
    print("CLES " + " ".join(ids)); sys.exit(0)
if not re.fullmatch(r"[a-z0-9]{1,12}", ident):
    refus("identifiant de clé : [a-z0-9]{1,12}")
if action == "ajouter":
    if ident in ids: refus(f"la clé {ident} existe déjà")
    cle = base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip("=")
    print(",".join([f"{ident}:{cle}"] + ancien))
elif action == "retirer":
    if ident not in ids: refus(f"la clé {ident} n'est pas dans le trousseau")
    if ids[0] == ident: refus(f"{ident} est la clé en tête (elle chiffre) : en ajouter une neuve d'abord")
    print(",".join(e for e in ancien if not e.startswith(f"{ident}:")))
else:
    refus("action : ajouter, retirer ou lister")
PY
)" || exit $?

if [[ "$action" == "lister" ]]; then echo "${neuf#CLES }"; exit 0; fi
NEUF="$neuf" python3 -I -c 'import json,os,sys; sys.stdout.write(json.dumps({"JETONS_CLES": os.environ["NEUF"]}))' \
  | nomad-v var "$jeu" fusionner "$chemin" 2>&1 | grep -E "ajoutées|modifiées" || { echo "NON ABOUTI : écriture de $chemin" >&2; exit 2; }
NOMAD_TOKEN="$NOMAD_VAR_TOKEN" nomad var get -item JETONS_CLES "$chemin" 2>/dev/null | python3 -I -c 'import sys; print("clés maintenant : " + " ".join(e.split(":",1)[0] for e in sys.stdin.read().strip().split(",") if e))'
