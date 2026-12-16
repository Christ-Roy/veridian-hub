#!/usr/bin/env python3
"""`hub appliquer` (organisation as code, 15/12/2026) : un fichier faux est refusé AVANT le premier appel ; à blanc, aucune écriture
au Hub et chaque app reçoit --a-blanc ; une app sans `<app>-admin` reste en attente ; appliqué, l'identité naît au Hub avant les apps.
Lancer : python3 cli/tests/test_appliquer.py (CI du Hub). Sortie : 0 tout passe, 1 un cas échoue."""
import importlib.machinery
import importlib.util
import io
import json
import os
import stat
import sys
import tempfile
import types
from contextlib import redirect_stdout

CHEMIN = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "hub")
chargeur = importlib.machinery.SourceFileLoader("hub_cli", CHEMIN)
spec = importlib.util.spec_from_loader("hub_cli", chargeur)
hub = importlib.util.module_from_spec(spec)
chargeur.exec_module(hub)

appels = []


def faux_call(env, method, route, body=None, query=None, timeout=20):
    appels.append((method, route, body))
    if route == "users-lookup":
        return 200, {"tenants": []}
    if route == "users/create":
        return 200, {"organisation": {"tenant_id": "t-neuf"}}
    if method == "GET":
        return 200, {"document": None, "reglee": False, "emissions": []}
    if route.endswith("/membres"):
        return 200, {"lignes": [{"email": m["email"], "etat": "preinscrit"} for m in body["membres"]]}
    return 200, {"ok": True}


hub.call = faux_call
dossier = tempfile.mkdtemp(prefix="appliquer-")
# Faux academy-admin : rend son argv en JSON, et la section qu'il a reçue.
faux = os.path.join(dossier, "academy-admin")
with open(faux, "w") as f:
    f.write("#!/usr/bin/env python3\nimport json, sys\nd = json.load(open(sys.argv[2]))\n"
            "print(json.dumps({'plan': [{'etape': 'argv', 'etat': 'fait', 'detail': sys.argv[1:] [1:] if False else sys.argv[3:]}, "
            "{'etape': 'tenant', 'etat': 'fait', 'detail': d.get('tenant')}, {'etape': 'heures', 'etat': 'fait', 'detail': d.get('reglages')}]}))\n")
os.chmod(faux, os.stat(faux).st_mode | stat.S_IEXEC)
# Hermétique : jamais les vrais <app>-admin de la machine (prospection-admin existe).
hub._admin_de = lambda app: faux if app == "academy" else None


def ecrire(contenu):
    f = os.path.join(dossier, f"org-{len(os.listdir(dossier))}.json")
    with open(f, "w", encoding="utf-8") as h:
        json.dump(contenu, h, ensure_ascii=False)
    return f


def lancer(fichier, a_blanc):
    appels.clear()
    tampon = io.StringIO()
    code = 0
    try:
        with redirect_stdout(tampon):
            hub.cmd_appliquer(types.SimpleNamespace(env="prod", fichier=fichier, a_blanc=a_blanc))
    except SystemExit as e:
        code = e.code or 0
    try:
        return code, json.loads(tampon.getvalue())
    except ValueError:
        return code, tampon.getvalue()


BON = {"nom": "École X", "responsable": {"email": "dir@x.test"}, "membres": ["a@x.test", {"email": "b@x.test", "role": "admin"}],
       "marque": {"primaire": "#112233"}, "apps": {"academy": {"reglages": {"heures_prevues": 14}}, "prospection": {"cible": "x"}, "notifuse": None}}
echecs = []

for nom, faux_fichier in (("clé inconnue", {**BON, "inconnu": 1}), ("adresse fausse", {**BON, "responsable": {"email": "pas-une-adresse"}}),
                          ("app inconnue", {**BON, "apps": {"jeu": {}}}), ("couleur fausse", {**BON, "marque": {"primaire": "rouge"}}),
                          ("rôle faux", {**BON, "membres": [{"email": "a@x.test", "role": "chef"}]})):
    code, r = lancer(ecrire(faux_fichier), False)
    if code != 1 or appels:
        echecs.append(f"{nom} : code {code} (1 attendu), appels {appels}")

code, r = lancer(ecrire(BON), True)
ecritures = [x for x in appels if x[0] != "GET" and x[1] != "users-lookup"]
etats = {e["etape"]: e for e in r["plan"]} if isinstance(r, dict) else {}
if code != 0 or ecritures:
    echecs.append(f"à blanc : code {code}, écritures {ecritures}")
if "--a-blanc" not in (etats.get("app academy", {}).get("detail") or [{}])[0].get("detail", []):
    echecs.append(f"à blanc : academy-admin n'a pas reçu --a-blanc ({etats.get('app academy')})")
if etats.get("app prospection", {}).get("etat") != "en_attente":
    echecs.append(f"app sans <app>-admin : en_attente attendu ({etats.get('app prospection')})")
if "app notifuse" in etats:
    echecs.append("une app sans section ne doit rien lancer")

code, r = lancer(ecrire(BON), False)
routes = [(m, rt) for m, rt, _ in appels]
if routes[:1] != [("POST", "users/create")] or ("PUT", "organisations/t-neuf") not in routes or ("POST", "organisations/t-neuf/membres") not in routes:
    echecs.append(f"appliqué : identité puis organisation puis membres attendus ({routes})")
reglage = next((b for m, rt, b in appels if (m, rt) == ("PUT", "organisations/t-neuf")), {})
if reglage.get("modules") != ["academy", "notifuse", "prospection"] or reglage.get("couleur_primaire") != "#112233":
    echecs.append(f"appliqué : modules et marque mal posés ({reglage})")
etats = {e["etape"]: e for e in r["plan"]} if isinstance(r, dict) else {}
academy = etats.get("app academy", {}).get("detail") or []
if code != 0 or "app prospection" not in r.get("en_attente", []) or not any(e.get("etape") == "tenant" and e.get("detail") == "t-neuf" for e in academy):
    echecs.append(f"appliqué : academy reçoit l'organisation du Hub, prospection en attente (sortie 0, listée) ({code}, {academy})")

# 16/12 (prod) : une app cochée pas encore reliée rend 207 ; c'est une attente, jamais un échec (la sortie reste 0).
_vrai_call = hub.call


def call_207(env, method, route, body=None, query=None, timeout=20):
    if method == "PUT" and route.startswith("organisations/"):
        appels.append((method, route, body))
        return 207, {"emissions": [{"app": "academy", "etat": "applique"}, {"app": "notifuse", "etat": "echec", "detail": "espace_non_relie"}], "retraits": []}
    if route.endswith("/membres") and method == "POST":
        appels.append((method, route, body))
        return 207, {"lignes": [{"email": m["email"], "etat": "preinscrit"} for m in body["membres"]]}
    if method == "GET" and route.startswith("organisations/"):
        return 200, {"document": {"nom": "École X"}, "emissions": [{"app": "academy", "etat": "applique", "a_jour": True},
                                                                  {"app": "notifuse", "etat": "echec", "a_jour": False}]}
    return _vrai_call(env, method, route, body, query, timeout)


hub.call = call_207
code, r = lancer(ecrire({**BON, "apps": {"notifuse": None, "academy": None}}), False)
etats = {e["etape"]: e for e in r["plan"]} if isinstance(r, dict) else {}
if code != 0 or etats.get("organisation réglée", {}).get("etat") != "en_attente" or etats.get("membres", {}).get("etat") != "en_attente":
    echecs.append(f"207 : en_attente et sortie 0 attendus ({code}, {[(k, v['etat']) for k, v in etats.items()]})")
if "notifuse" not in json.dumps(etats.get("organisation réglée", {}).get("detail")):
    echecs.append(f"207 : l'app qui attend doit être nommée ({etats.get('organisation réglée')})")
hub.call = _vrai_call

# 16/12 : réglage d'abord en attente (app pas encore reliée), puis l'app pose son espace : l'état final relu dit « fait ».
def call_relu(env, method, route, body=None, query=None, timeout=20):
    if method == "PUT" and route.startswith("organisations/"):
        appels.append((method, route, body))
        return 207, {"emissions": [{"app": "academy", "etat": "echec", "detail": "tenant_not_linked"}], "retraits": []}
    if method == "GET" and route.startswith("organisations/"):
        return 200, {"document": {"nom": "École X"}, "emissions": [{"app": "academy", "etat": "applique", "a_jour": True}]}
    return _vrai_call(env, method, route, body, query, timeout)


hub.call = call_relu
code, r = lancer(ecrire({**BON, "membres": [], "apps": {"academy": {"reglages": {"heures_prevues": 14}}}}), False)
etats = {e["etape"]: e for e in r["plan"]} if isinstance(r, dict) else {}
if code != 0 or etats.get("organisation réglée", {}).get("etat") != "fait":
    echecs.append(f"relu après les apps : « fait » attendu ({code}, {etats.get('organisation réglée')})")
hub.call = _vrai_call

print("\n".join(echecs) if echecs else "hub appliquer : fichier faux refusé avant tout appel, à blanc sans écriture, identité au Hub d'abord, chaque app reçoit sa section")
sys.exit(1 if echecs else 0)
