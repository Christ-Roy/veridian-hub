#!/usr/bin/env bash
# Contrôles propres au Hub, joués AVANT `gardes pre-push` (.husky/pre-push). Courts, et chacun a déjà coûté une CI rouge :
# - check-node-version : une seule majeure de Node, celle de l'image (12/12 : CI en Node 20, image en Node 22) ;
# - check-env-sync : chaque variable lue par le code est documentée (12/12 : COFFRE_WORKER_URL refusée par la CI après le push) ;
# - contrat variables-job : chaque variable lue est rendue par le job Nomad ou déclarée facultative (hors du bastion : lourd).
# `gardes` ne joue plus son palier « rapide » au push (décision du 03/10) : ces trois-là, si.
# Sorties : 0 = tout vert ; autre = refus, le contrôle fautif est nommé.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)" || exit 2
echo "pre-push du Hub : version de Node, variables d'environnement, contrat du job"
scripts/ci/check-node-version.sh || { echo "PUSH REFUSÉ — version de Node (scripts/ci/check-node-version.sh)" >&2; exit 1; }
scripts/ci/check-env-sync.sh >/tmp/hub-env-sync.$$ 2>&1 || { tail -20 /tmp/hub-env-sync.$$ >&2; rm -f /tmp/hub-env-sync.$$; echo "PUSH REFUSÉ — variables d'environnement (scripts/ci/check-env-sync.sh)" >&2; exit 1; }
rm -f /tmp/hub-env-sync.$$
scripts/ci/lourd-ou-local.sh bash -c 'npx vitest run __tests__/contrat/variables-job.test.ts' || { echo "PUSH REFUSÉ — contrat variables-job (__tests__/contrat/variables-job.test.ts)" >&2; exit 1; }
echo "pre-push du Hub : vert"
