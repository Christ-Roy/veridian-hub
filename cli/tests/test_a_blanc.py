#!/usr/bin/env python3
"""`--a-blanc` n'écrit RIEN (13/12 : `hub org regler … --a-blanc` a renommé une organisation de client en prod).

Le CLI est chargé tel quel, `call` est remplacé par un enregistreur : un essai ne doit émettre que des lectures (GET), et une commande qui
ne sait pas faire d'essai doit refuser (sortie 2) sans rien appeler. Lancer : python3 cli/tests/test_a_blanc.py (CI du Hub)
Sortie : 0 tout passe, 1 un cas échoue.
"""
import importlib.machinery
import importlib.util
import os
import sys
import types

CHEMIN = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "hub")
chargeur = importlib.machinery.SourceFileLoader("hub_cli", CHEMIN)
spec = importlib.util.spec_from_loader("hub_cli", chargeur)
hub = importlib.util.module_from_spec(spec)
chargeur.exec_module(hub)

appels = []
NEUVE = {"oui": False}  # organisation jamais réglée : le Hub rend `document: null` (15/12)


def faux_call(env, method, route, body=None, query=None, timeout=20):
    appels.append((method, route))
    if method == "GET":
        if NEUVE["oui"]:
            return 200, {"document": None, "reglee": False, "emissions": []}
        return 200, {"document": {"type": "individuel", "nom": "Ancien nom", "modules": ["notifuse"], "marque": {"couleur_primaire": "#112233"}}, "emissions": []}
    return 200, {"ok": True}


hub.call = faux_call


def args(**k):
    base = dict(env="prod", geste="regler", tenant="t-1", fichier=None, a_blanc=True, exempter=False, personne=None, type=None, nom=None,
                primaire=None, accent=None, modules=None, reglages=None, issuer=None, client_id=None, saml_sso=None, session_jours=None,
                alias=None, domaines=None, creation_auto=False)
    base.update(k)
    return types.SimpleNamespace(**base)


def lancer(a):
    appels.clear()
    try:
        hub.cmd_org(a)
    except SystemExit as e:
        return e.code
    return 0


echecs = []
code = lancer(args(geste="regler", nom="Nouveau nom", type="organisation", modules="notifuse,prospection"))
ecritures = [x for x in appels if x[0] != "GET"]
if ecritures or code != 0:
    echecs.append(f"regler --a-blanc : code {code}, écritures {ecritures}")

# 15/12 (Academy) : sur une organisation neuve, l'essai rendait organisation_non_reglee (sortie 2) au lieu de décrire ce qu'il ferait.
NEUVE["oui"] = True
code = lancer(args(geste="regler", nom="École X", type="organisation", modules="academy"))
NEUVE["oui"] = False
if code != 0 or [x for x in appels if x[0] != "GET"]:
    echecs.append(f"regler --a-blanc sur une organisation neuve : code {code} (0 attendu), appels {appels}")

# 16/12 : la couleur se lisait sous marque.primaire (absente du document) : une couleur inchangée était annoncée comme changée.
import io, contextlib, json as _json
tampon = io.StringIO()
with contextlib.redirect_stdout(tampon):
    code = lancer(args(geste="regler", primaire="#112233"))
sortie = _json.loads(tampon.getvalue()[tampon.getvalue().index("{"):])
if "couleur_primaire" in sortie.get("changerait", {}):
    echecs.append(f"regler --a-blanc : couleur inchangée annoncée comme changée ({sortie['changerait']})")

for geste in ("idp", "liens", "connexion", "annuler"):
    code = lancer(args(geste=geste, fichier="x"))
    if appels or code != 2:
        echecs.append(f"{geste} --a-blanc : code {code} (2 attendu), appels {appels}")

code = lancer(args(geste="regler", nom="Nouveau nom", a_blanc=False))
if ("PUT", "organisations/t-1") not in appels:
    echecs.append(f"témoin : regler sans --a-blanc n'écrit pas ({appels})")

print("\n".join(echecs) if echecs else "--a-blanc : aucun appel d'écriture, refus net ailleurs, témoin écrit")
sys.exit(1 if echecs else 0)
