#!/usr/bin/env bash
# Redémarre les copies d'un groupe Nomad UNE À LA FOIS, pour qu'une clé posée dans sa Variable soit relue sans coupure.
# Pourquoi (11/12) : les gabarits de secrets du Hub sont en change_mode « noop » ; avant, toute écriture dans nomad/jobs/hub
# redémarrait les deux copies en même temps (503 mesuré à 18:02). Sert aussi à Prospection (deux copies, gabarit noop).
#   scripts/redemarrer-roulant.sh hub stack https://app.veridian.site/api/health
#   scripts/redemarrer-roulant.sh prospection stack https://prospection.app.veridian.site/api/version
# Entre deux copies : la copie redémarrée tourne depuis 30 s au moins et l'adresse publique répond 200 trois fois de suite.
# MESURER_SEULEMENT=1 : attend et mesure le rendu de chaque copie sans rien redémarrer (épreuve du garde).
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

# Le rendu d'abord (parente, 12/12) : les gabarits sont en `noop`, une Variable écrite ne s'applique qu'au redémarrage, et un
# redémarrage lancé AVANT que le gabarit ait rendu la nouvelle valeur repart sur l'ancienne (12/12 : le Hub a gardé un second
# secret de Mail après son retrait). On attend donc que le fichier rendu de chaque copie soit plus récent que la dernière
# écriture des Variables du job. Mesure impossible : NON ABOUTI, on ne redémarre pas à l'aveugle. RENDU=tâche:chemin.
[ "$JOB" = hub ] && RENDU=${RENDU:-hub:/secrets/hub.env}
[ -n "${RENDU:-}" ] || { echo "NON ABOUTI : RENDU=tâche:/chemin/du/fichier/rendu à donner pour $JOB : aucun redémarrage"; exit 2; }
jeton_var() { grep -oE '^NOMAD_VAR_TOKEN=.*' "$HOME/credentials/nomad-var-$JOB.env" 2>/dev/null | cut -d= -f2- | tr -d '"'; }
derniere_ecriture() {   # plus grand ModifyTime (s) des Variables lues par le job ; 0 si aucune lisible
  local d=0 t chemin
  for chemin in "nomad/jobs/$JOB" "nomad/jobs/$JOB/$GROUPE" "nomad/jobs/$JOB/$GROUPE/${RENDU%%:*}"; do
    t=$(curl -s -H "X-Nomad-Token: $(jeton_var)" "$NOMAD_ADDR/v1/var/$chemin" | jq -r '.ModifyTime // 0' 2>/dev/null)
    [[ "$t" =~ ^[0-9]+$ ]] && [ $(( t / 1000000000 )) -gt "$d" ] && d=$(( t / 1000000000 ))
  done; echo "$d"; }
DERNIERE=$(derniere_ecriture)
[ "$DERNIERE" -gt 0 ] || { nomad-v acl mint "var-$JOB" >/dev/null 2>&1; DERNIERE=$(derniere_ecriture); }   # jeton de 24 h expiré
[ "$DERNIERE" -gt 0 ] || { echo "NON ABOUTI : date de la dernière écriture des Variables de $JOB illisible (jeton var-$JOB ?) : aucun redémarrage"; exit 2; }
EXEC_JETON=$(nomad-v acl mint exec 30m 2>/dev/null)
rendu_de() { NOMAD_TOKEN=$EXEC_JETON timeout 30 nomad alloc exec -task "${RENDU%%:*}" "$1" stat -c %Y "${RENDU#*:}" 2>/dev/null | tr -dc '0-9'; }

for A in $COPIES; do
  while :; do
    r=$(rendu_de "$A")
    [ -n "$r" ] || { echo "NON ABOUTI : date du rendu ${RENDU#*:} de ${A:0:8} illisible : aucun redémarrage"; exit 2; }
    if [ "$r" -ge "$DERNIERE" ]; then
      echo "$(date +%T) rendu de ${A:0:8} à jour ($(date -d @"$r" +%T) ≥ écriture $(date -d @"$DERNIERE" +%T))"; break
    fi
    # Le gabarit ne lit que des clés nommées : une écriture qui ne change pas son résultat ne réécrit pas le fichier.
    # Passé GRACE secondes après l'écriture sans nouveau rendu, le gabarit a eu le temps : rien à attendre de plus.
    if [ $(( $(date +%s) - DERNIERE )) -ge "${GRACE:-90}" ]; then
      echo "$(date +%T) rendu de ${A:0:8} inchangé ${GRACE:-90} s après l'écriture de $(date -d @"$DERNIERE" +%T) : la clé écrite ne touche pas ce gabarit"; break
    fi
    echo "$(date +%T) ${A:0:8} : écriture de $(date -d @"$DERNIERE" +%T) pas encore rendue (rendu de $(date -d @"$r" +%T)), attente"
    sleep 5
  done
  [ "${MESURER_SEULEMENT:-0}" = 1 ] && continue   # épreuve : mesure le rendu, ne redémarre rien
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
