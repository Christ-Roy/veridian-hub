#!/usr/bin/env bash
# Redémarre les copies d'un groupe Nomad UNE À LA FOIS, pour qu'une clé posée dans sa Variable soit relue sans coupure.
# Pourquoi (11/12) : les gabarits de secrets du Hub sont en change_mode « noop » ; avant, toute écriture dans nomad/jobs/hub
# redémarrait les deux copies en même temps (503 mesuré à 18:02). Sert aussi à Prospection (deux copies, gabarit noop).
#   scripts/redemarrer-roulant.sh hub stack https://app.veridian.site/api/health
#   scripts/redemarrer-roulant.sh prospection stack https://prospection.app.veridian.site/api/version
# Entre deux copies : la copie redémarrée tourne depuis 30 s au moins et l'adresse publique répond 200 trois fois de suite.
# Sortie : 0 toutes redémarrées · 1 une copie n'est pas revenue (arrêt, les suivantes ne sont pas touchées) · 2 non abouti.
set -uo pipefail
JOB=${1:?job}; GROUPE=${2:?groupe}; URL=${3:?adresse de santé publique}
set -a; source ~/credentials/nomad-bastion.env || exit 2; set +a
export NOMAD_ADDR=${NOMAD_ADDR:-http://100.108.136.89:4646}
LECTURE=$NOMAD_TOKEN; ECRITURE=${NOMAD_DEPLOY_TOKEN:-$NOMAD_TOKEN}
api() { curl -sf -H "X-Nomad-Token: $LECTURE" "$NOMAD_ADDR/v1/$1"; }
sonde() { curl -s -o /dev/null -m 8 -w '%{http_code}' "$URL"; }

COPIES=$(api "job/$JOB/allocations" | jq -r --arg g "$GROUPE" '.[]|select(.ClientStatus=="running" and .DesiredStatus=="run" and .TaskGroup==$g)|.ID') \
  || { echo "NON ABOUTI : allocations de $JOB illisibles"; exit 2; }
[ -n "$COPIES" ] || { echo "NON ABOUTI : aucune copie de $JOB/$GROUPE en cours"; exit 2; }
[ "$(printf '%s\n' "$COPIES" | wc -l)" -ge 2 ] || echo "⚠ une seule copie de $JOB/$GROUPE : son redémarrage coupe le service le temps qu'elle revienne"

for A in $COPIES; do
  echo "$(date +%T) redémarre ${A:0:8} ($JOB/$GROUPE), santé publique avant : $(sonde)"
  NOMAD_TOKEN=$ECRITURE nomad alloc restart "$A" >/dev/null 2>&1 || { echo "ÉCHEC : redémarrage de ${A:0:8} refusé"; exit 1; }
  debut=$(date +%s); bons=0
  while [ $(( $(date +%s) - debut )) -lt 300 ]; do
    sleep 5
    etats=$(api "allocation/$A" | jq -r '[.TaskStates[]|select(.State!="dead" or .Failed==true)|.State]|unique|join(",")')
    code=$(sonde)
    if [ "$etats" = running ] && [ $(( $(date +%s) - debut )) -ge 30 ] && [ "$code" = 200 ]; then bons=$((bons + 1)); else bons=0; fi
    [ "$bons" -ge 3 ] && break
  done
  [ "$bons" -ge 3 ] || { echo "COPIE ${A:0:8} PAS REVENUE en 5 min (tâches : ${etats:-?}, santé : $code) : arrêt"; exit 1; }
  echo "  $(date +%T) ${A:0:8} revenue"
done
echo "$(date +%T) FINI : $(printf '%s\n' "$COPIES" | wc -l) copie(s), santé publique $(sonde)"
