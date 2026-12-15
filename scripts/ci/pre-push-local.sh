#!/usr/bin/env bash
# Contrôles propres au Hub, joués AVANT `gardes pre-push` (.husky/pre-push). Courts, et chacun a déjà coûté une CI rouge :
# - check-node-version : une seule majeure de Node, celle de l'image (12/12 : CI en Node 20, image en Node 22) ;
# - check-env-sync : chaque variable lue par le code est documentée (12/12 : COFFRE_WORKER_URL refusée par la CI après le push) ;
# - contrat variables-job : chaque variable lue est rendue par le job Nomad ou déclarée facultative (hors du bastion : lourd) ;
# - api-reference : chaque route a sa commande (hub ou veridian) ou une exemption motivée, docs/API.md à jour (15/12).
# `gardes` ne joue plus son palier « rapide » au push (décision du 03/10) : ces trois-là, si.
# Sorties : 0 = tout vert ; autre = refus, le contrôle fautif est nommé.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)" || exit 2
echo "pre-push du Hub : version de Node, variables d'environnement, contrat du job, API/CLI/doc"
scripts/ci/check-node-version.sh || { echo "PUSH REFUSÉ — version de Node (scripts/ci/check-node-version.sh)" >&2; exit 1; }
scripts/ci/check-env-sync.sh >/tmp/hub-env-sync.$$ 2>&1 || { tail -20 /tmp/hub-env-sync.$$ >&2; rm -f /tmp/hub-env-sync.$$; echo "PUSH REFUSÉ — variables d'environnement (scripts/ci/check-env-sync.sh)" >&2; exit 1; }
rm -f /tmp/hub-env-sync.$$
scripts/ci/lourd-ou-local.sh bash -c 'npx vitest run __tests__/contrat/variables-job.test.ts' || { echo "PUSH REFUSÉ — contrat variables-job (__tests__/contrat/variables-job.test.ts)" >&2; exit 1; }
# API, CLI et doc (Robert, 15/12/2026 : « le même système de blocage que les tests d'API ») : route sans commande, fuite admin vers
# client, doc en retard. Le garde est court ; ses sabotages (vus rouges) calculent hors du bastion.
python3 scripts/ci/api-reference.py || { echo "PUSH REFUSÉ — API, CLI et doc divergent (scripts/ci/api-reference.py ; --ecrire régénère docs/API.md)" >&2; exit 1; }
scripts/ci/lourd-ou-local.sh python3 scripts/ci/test_api_reference.py || { echo "PUSH REFUSÉ — le garde d'API n'est plus vu rouge (scripts/ci/test_api_reference.py)" >&2; exit 1; }
echo "pre-push du Hub : vert"
