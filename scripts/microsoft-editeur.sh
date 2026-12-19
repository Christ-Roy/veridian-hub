#!/usr/bin/env bash
# Vérification d'éditeur Microsoft (VER-295, gratuite) des applications Entra du Hub : l'écran de consentement affiche alors « Veridian »
# avec le badge bleu au lieu de « non vérifié ». docs/VERIFICATION-GOOGLE.md (même chantier, VER-289).
#
# Microsoft exige : (1) un domaine vérifié par DNS dans le locataire Entra, identique au domaine de l'adresse du compte Partner Center ;
# (2) un identifiant de partenaire (MPN, programme Microsoft AI Cloud Partner, gratuit), que seul Robert peut obtenir (vérification de
# l'entreprise) ; (3) cet identifiant posé sur chaque application.
#
#   scripts/microsoft-editeur.sh etat                 domaine du locataire, éditeur de chaque application (lecture seule)
#   scripts/microsoft-editeur.sh domaine              ajoute veridian.site au locataire, pose le TXT chez Cloudflare, fait vérifier
#   scripts/microsoft-editeur.sh publier <MPN_ID>     pose l'éditeur vérifié sur les applications du Hub
# Sortie : 0 fait, 1 refusé ou à reprendre (le message dit quoi), 2 non abouti (az, Graph, Cloudflare injoignables).
set -euo pipefail
DOMAINE=veridian.site
APPS=("Veridian Hub Sign-in" "Veridian Integrations")
G=https://graph.microsoft.com/v1.0

graph() { az rest --method "$1" --url "$G$2" ${3:+--body "$3"} --headers Content-Type=application/json -o json 2>/dev/null; }
objet() { graph GET "/applications?\$filter=displayName eq '$1'&\$select=id,appId,displayName,publisherDomain,verifiedPublisher" | python3 -I -c 'import json,sys; v=json.load(sys.stdin)["value"]; print(v[0]["id"] if v else "")'; }

case "${1:-}" in
  etat)
    graph GET "/domains" | python3 -I -c 'import json,sys; print("domaines :", ", ".join(f"{d["id"]}{" (vérifié)" if d["isVerified"] else " (NON vérifié)"}" for d in json.load(sys.stdin)["value"]))' || { echo "NON ABOUTI : Graph (az login ?)" >&2; exit 2; }
    for a in "${APPS[@]}"; do
      graph GET "/applications?\$filter=displayName eq '$a'&\$select=displayName,publisherDomain,verifiedPublisher" \
        | python3 -I -c 'import json,sys; [print(f"{x["displayName"]} : domaine {x["publisherDomain"]}, éditeur vérifié {(x.get("verifiedPublisher") or {}).get("displayName") or "AUCUN"}") for x in json.load(sys.stdin)["value"]]'
    done ;;
  domaine)
    if ! graph GET "/domains/$DOMAINE" >/dev/null; then graph POST "/domains" "{\"id\":\"$DOMAINE\"}" >/dev/null || { echo "NON ABOUTI : ajout de $DOMAINE au locataire" >&2; exit 2; }; fi
    if graph GET "/domains/$DOMAINE" | python3 -I -c 'import json,sys; sys.exit(0 if json.load(sys.stdin)["isVerified"] else 1)'; then echo "$DOMAINE déjà vérifié"; exit 0; fi
    txt="$(graph GET "/domains/$DOMAINE/verificationDnsRecords" | python3 -I -c 'import json,sys; print(next(r["text"] for r in json.load(sys.stdin)["value"] if r["recordType"]=="Txt"))')"
    TXT="$txt" ops lease cloudflare -r "VER-295 : preuve du domaine pour Microsoft Entra" -p "DNS Write" -z "$DOMAINE" -- bash -c '
      z=$(curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4/zones?name='"$DOMAINE"'" | python3 -I -c "import json,sys; print(json.load(sys.stdin)[\"result\"][0][\"id\"])")
      deja=$(curl -s -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" "https://api.cloudflare.com/client/v4/zones/$z/dns_records?type=TXT&name='"$DOMAINE"'" | python3 -I -c "import json,os,sys; print(any(r[\"content\"].strip(\"\\\"\")==os.environ[\"TXT\"] for r in json.load(sys.stdin)[\"result\"]))")
      [ "$deja" = True ] || curl -s -X POST -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" -H "Content-Type: application/json" "https://api.cloudflare.com/client/v4/zones/$z/dns_records" \
        --data "{\"type\":\"TXT\",\"name\":\"'"$DOMAINE"'\",\"content\":\"$TXT\",\"ttl\":300,\"comment\":\"VER-295 Microsoft Entra\"}" | python3 -I -c "import json,sys; sys.exit(0 if json.load(sys.stdin)[\"success\"] else 1)"' \
      || { echo "NON ABOUTI : TXT chez Cloudflare" >&2; exit 2; }
    for i in 1 2 3 4 5 6; do
      if graph POST "/domains/$DOMAINE/verify" >/dev/null; then echo "$DOMAINE vérifié dans le locataire Entra"; exit 0; fi
      sleep 20
    done
    echo "À REPRENDRE : TXT posé, Microsoft ne le voit pas encore (propagation) ; relancer dans 10 min" >&2; exit 1 ;;
  publier)
    mpn="${2:-}"; [[ "$mpn" =~ ^[0-9]{6,10}$ ]] || { echo "usage : $0 publier <MPN_ID numérique>" >&2; exit 1; }
    for a in "${APPS[@]}"; do
      id="$(objet "$a")"; [ -n "$id" ] || { echo "NON ABOUTI : application « $a » introuvable" >&2; exit 2; }
      graph POST "/applications/$id/setVerifiedPublisher" "{\"verifiedPublisherId\":\"$mpn\"}" >/dev/null \
        || { echo "REFUSÉ pour « $a » : domaine du compte Partner Center différent de $DOMAINE, ou compte pas encore vérifié" >&2; exit 1; }
      echo "« $a » : éditeur vérifié posé"
    done
    "$0" etat ;;
  *) echo "usage : $0 etat | domaine | publier <MPN_ID>" >&2; exit 1 ;;
esac
