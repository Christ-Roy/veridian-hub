#!/usr/bin/env python3
"""Les 15 routes admin « a_couvrir » (15/12/2026, Robert : « le CLI doit intégrer toute l'API obligatoirement ») : chaque commande
ajoutée ou élargie appelle la bonne route, avec le bon verbe et le bon corps, et refuse sans rien appeler quand son geste est
destructif sans --confirm, ou sans essai (--a-blanc). Le CLI est chargé tel quel, `call` est remplacé par un enregistreur.
Lancer : python3 cli/tests/test_couverture_admin.py (CI du Hub). Sortie : 0 tout passe, 1 un cas échoue."""
import importlib.machinery
import importlib.util
import os
import sys
import tempfile
import types
from urllib.parse import quote

CHEMIN = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "hub")
chargeur = importlib.machinery.SourceFileLoader("hub_cli", CHEMIN)
spec = importlib.util.spec_from_loader("hub_cli", chargeur)
hub = importlib.util.module_from_spec(spec)
chargeur.exec_module(hub)

appels = []
REPONSES = {}  # route -> (status, payload) pour les appels qui doivent rendre autre chose que 200


def faux_call(env, method, route, body=None, query=None, timeout=20, raw=None, ctype=None):
    appels.append({"m": method, "r": route, "corps": body, "q": query, "raw": raw, "ctype": ctype})
    return REPONSES.get(route, (200, {"ok": True}))


hub.call = faux_call


def args(**k):
    base = dict(env="prod", tenant="t-1", email=None, quoi="provisionnes", fichier=None, geste="logo", retirer=False, a_blanc=False,
                action="lister", cible=None, retour=None, confirm=False, critique=False, depuis=None, apps="academy,notifuse",
                definir=None, nouvel_email=None, nom=None, exempter=False, personne=None)
    base.update(k)
    return types.SimpleNamespace(**base)


def lancer(fonction, a):
    appels.clear()
    try:
        fonction(a)
    except SystemExit as e:
        return e.code
    return 0


echecs = []


def attendu(nom, code, code_attendu, appels_attendus):
    vus = [(x["m"], x["r"]) for x in appels]
    if code != code_attendu or vus != appels_attendus:
        echecs.append(f"{nom} : code {code} (attendu {code_attendu}), appels {vus} (attendus {appels_attendus})")


def manque(nom, fonction):
    if fonction is None:
        echecs.append(f"{nom} : commande absente")
        return True
    return False


# alerte-test : info sans confirmation ; critique (mail d'urgence libellé ESSAI) refusé sans --confirm
fn = getattr(hub, "cmd_alerte_test", None)
if not manque("alerte-test", fn):
    attendu("alerte-test info", lancer(fn, args()), 0, [("POST", "alerte-test")])
    attendu("alerte-test critique sans --confirm", lancer(fn, args(critique=True)), 2, [])
    attendu("alerte-test critique --confirm", lancer(fn, args(critique=True, confirm=True)), 0, [("POST", "alerte-test")])
    if appels[-1]["corps"] != {"gravite": "critique"}:
        echecs.append(f"alerte-test critique : corps {appels[-1]['corps']}")

# comptes sans-preuve : lecture
attendu("comptes sans-preuve", lancer(hub.cmd_comptes, args(quoi="sans-preuve")), 0, [("GET", "comptes-sans-preuve")])

# connecteur : lister lit ; sonder et desinscrire écrivent chez un tiers, refusés sans --confirm
fn = getattr(hub, "cmd_connecteur", None)
if not manque("connecteur", fn):
    attendu("connecteur lister", lancer(fn, args(action="lister")), 0, [("GET", "connecteurs")])
    attendu("connecteur sonder sans --confirm", lancer(fn, args(action="sonder", cible="github")), 2, [])
    attendu("connecteur sonder", lancer(fn, args(action="sonder", cible="github", confirm=True)), 0, [("POST", "connecteurs")])
    if appels[-1]["corps"] != {"connecteur": "github"}:
        echecs.append(f"connecteur sonder : corps {appels[-1]['corps']}")
    attendu("connecteur desinscrire sans --confirm", lancer(fn, args(action="desinscrire", cible="github", retour="https://x")), 2, [])
    attendu("connecteur desinscrire", lancer(fn, args(action="desinscrire", cible="github", retour="https://x", confirm=True)), 0, [("DELETE", "connecteurs")])
    if appels[-1]["corps"] != {"connecteur": "github", "retour": "https://x", "confirm": True}:
        echecs.append(f"connecteur desinscrire : corps {appels[-1]['corps']}")

# ip-vue : lecture
fn = getattr(hub, "cmd_ip_vue", None)
if not manque("ip-vue", fn):
    attendu("ip-vue", lancer(fn, args()), 0, [("GET", "ip-vue")])

# org logo : octets d'image PUT, retrait DELETE ; jamais d'essai (--a-blanc refusé sans appel)
with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as f:
    f.write(b"\x89PNG\r\n\x1a\nfaux")
    png = f.name
attendu("org logo --a-blanc refusé", lancer(hub.cmd_org, args(geste="logo", fichier=png, a_blanc=True)), 2, [])
attendu("org logo poser", lancer(hub.cmd_org, args(geste="logo", fichier=png)), 0, [("PUT", "organisations/t-1/logo")])
if appels and (appels[-1]["raw"] != b"\x89PNG\r\n\x1a\nfaux" or appels[-1]["ctype"] != "image/png"):
    echecs.append(f"org logo poser : octets ou type {appels[-1]['ctype']}")
attendu("org logo retirer", lancer(hub.cmd_org, args(geste="logo", retirer=True)), 0, [("DELETE", "organisations/t-1/logo")])
os.unlink(png)

# programmes : lecture, fenêtre par défaut (24 h) ou depuis
fn = getattr(hub, "cmd_programmes", None)
if not manque("programmes", fn):
    attendu("programmes", lancer(fn, args(depuis="2026-12-01T00:00:00Z")), 0, [("GET", "programmes")])
    if appels and appels[-1]["q"] != {"depuis": "2026-12-01T00:00:00Z"}:
        echecs.append(f"programmes : requête {appels[-1]['q']}")

# liaisons : lecture
fn = getattr(hub, "cmd_liaisons", None)
if not manque("liaisons", fn):
    attendu("liaisons", lancer(fn, args()), 0, [("GET", "tenants/t-1/liaisons")])

# ouvrir : POST {apps} ; 207 = en partie, rendu avec son code de sortie 1
fn = getattr(hub, "cmd_ouvrir", None)
if not manque("ouvrir", fn):
    attendu("ouvrir", lancer(fn, args(apps="academy,notifuse")), 0, [("POST", "tenants/t-1/ouvrir")])
    if appels and appels[-1]["corps"] != {"apps": ["academy", "notifuse"]}:
        echecs.append(f"ouvrir : corps {appels[-1]['corps']}")
    REPONSES["tenants/t-1/ouvrir"] = (207, {"verdict": "partiel"})
    attendu("ouvrir 207 = code 1", lancer(fn, args(apps="academy")), 1, [("POST", "tenants/t-1/ouvrir")])
    REPONSES.clear()

# sites-propres : lecture ; remplacement exige --confirm, liste vide admise (plus rien n'est relayé)
fn = getattr(hub, "cmd_sites_propres", None)
if not manque("sites-propres", fn):
    attendu("sites-propres lire", lancer(fn, args()), 0, [("GET", "tenants/t-1/sites-propres")])
    attendu("sites-propres remplacer sans --confirm", lancer(fn, args(definir="a.fr")), 2, [])
    attendu("sites-propres remplacer", lancer(fn, args(definir="a.fr,b.fr", confirm=True)), 0, [("POST", "tenants/t-1/sites-propres")])
    if appels and appels[-1]["corps"] != {"domaines": ["a.fr", "b.fr"]}:
        echecs.append(f"sites-propres : corps {appels[-1]['corps']}")
    attendu("sites-propres vider", lancer(fn, args(definir="", confirm=True)), 0, [("POST", "tenants/t-1/sites-propres")])
    if appels and appels[-1]["corps"] != {"domaines": []}:
        echecs.append(f"sites-propres vider : corps {appels[-1]['corps']}")

# user : fiche par adresse, GET users/<adresse encodée>
fn = getattr(hub, "cmd_user_fiche", None)
if not manque("user (fiche GET)", fn):
    attendu("user fiche", lancer(fn, args(email="Ex@Test.fr")), 0, [("GET", "users/" + quote("ex@test.fr", safe=""))])

# users:identity : écriture (adresse ou nom), refusée sans --confirm
fn = getattr(hub, "cmd_users_identity", None)
if not manque("users:identity", fn):
    attendu("users:identity sans --confirm", lancer(fn, args(email="a@b.fr", nom="X")), 2, [])
    attendu("users:identity", lancer(fn, args(email="a@b.fr", nouvel_email="C@b.fr", nom="X", confirm=True)), 0, [("POST", "users/identity")])
    if appels and appels[-1]["corps"] != {"email": "a@b.fr", "new_email": "c@b.fr", "name": "X"}:
        echecs.append(f"users:identity : corps {appels[-1]['corps']}")

if echecs:
    print("ÉCHEC :")
    for e in echecs:
        print("  -", e)
    sys.exit(1)
print("OK : chaque geste appelle la bonne route, refus sans --confirm ni essai vérifiés")
sys.exit(0)
