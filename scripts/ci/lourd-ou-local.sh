#!/usr/bin/env bash
# lourd-ou-local.sh <commande...> : une étape lourde du pre-push, hors du bastion quand on y est (parente, 26/11 : charge 13 à 23
# pour 6 cœurs, faite des crochets des sessions). `lourd-si-bastion` la lance sur rise ou node02 ; ailleurs (CI, autre nœud) sur place.
# Contrat : 0 passe, 1 échoue (tout code non nul de la commande est ramené à 1 : tsc sort en 2 et ne doit jamais passer pour un
# NON ABOUTI), 2 = rien n'a tourné, push REFUSÉ.
# 12/12/2026 (parente) : plus AUCUN calcul sur le bastion depuis un crochet. Si lourd n'a rien fait tourner, l'étape n'est plus
# rejouée ici en nice 19 : le push est refusé avec un message. Ce repli faisait calculer la machine du control-plane Nomad dès que
# rise et node02 étaient pleins (charge 15 à 34 pour 6 cœurs le 11/12). Garde : nomad-veridian scripts/fusibles/garde-crochets-bastion.py.
set -u
cmd=$(printf '%q ' "$@")
interne="$cmd; rc=\$?; [ \$rc -eq 0 ] || exit 1"
LSB="$(command -v lourd-si-bastion 2>/dev/null || echo "$HOME/bin/lourd-si-bastion")"
if [ ! -x "$LSB" ]; then
  echo "lourd-ou-local : REFUS, lourd-si-bastion absent de cette machine ($LSB) ; étape non jouée, push refusé" >&2
  exit 2
fi
journal=$(mktemp); rc=0
"$LSB" bash -c "$interne" 2> >(tee "$journal" >&2) || rc=$?
wait
if [ "$rc" -eq 2 ] && grep -q "NON ABOUTI" "$journal"; then
  rm -f "$journal"
  echo "lourd-ou-local : REFUS, lourd n'a rien fait tourner ; étape non jouée, push refusé. Relancer le push plus tard." >&2
  exit 2
fi
rm -f "$journal"
[ "$rc" -eq 0 ] && exit 0 || exit 1
