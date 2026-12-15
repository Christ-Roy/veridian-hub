#!/usr/bin/env python3
"""Référence d'API du Hub et garde de couverture (Robert, 15/12/2026 : « si l'API est mise à jour, le CLI et la doc doivent l'être
aussi, avec le même système de blocage que les tests d'API » ; « le CLI doit intégrer toute l'API obligatoirement, et bien distinguer
le CLI admin Veridian du CLI des clients »). Modèle : veridian-academy, scripts/ci/api-reference.py.

Sources de vérité, jamais recopiées :
  - les routes : chaque `route.ts` sous app/ (méthodes exportées ; groupes « (x) » retirés) ;
  - le CLI admin `hub` : `python3 cli/hub __couverture` (registre COUVERTURE, aide lue dans argparse) ;
  - le CLI client `veridian` : `node public/cli/veridian.mjs __couverture` (registre COMMANDES) ;
  - les outils de la porte MCP : lib/mcp/porte.ts et lib/mcp/outils-hub/*.ts ;
  - les exemptions motivées : cli/exemptions.tsv.

  python3 scripts/ci/api-reference.py            vérifie (pre-push et CI) ; 0 vert, 1 rouge, 2 non abouti
  python3 scripts/ci/api-reference.py --ecrire   régénère docs/API.md

Rouge quand : une route (ou une méthode) n'a ni commande ni exemption motivée ; une commande cite une route disparue ; une commande
CLIENT cite une route d'administration ou de tâche planifiée (fuite) ; une commande client cite un outil `hub.*` absent de la porte ;
une sous-commande de `hub` manque au registre ; une exemption vise une route couverte ou disparue, ou n'a pas de motif ; la dette
« a_couvrir » grandit ou baisse sans que son plafond suive ; un outil de la porte n'a pas de description ; docs/API.md n'est pas
celui que l'on régénère. Non abouti (2) : un registre illisible ou une extraction sous son plancher.
"""
from __future__ import annotations

import glob
import json
import os
import re
import subprocess
import sys

RACINE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
DOC = os.path.join(RACINE, "docs", "API.md")
METHODES = ("GET", "POST", "PUT", "PATCH", "DELETE")  # OPTIONS et HEAD : prévols CORS, jamais un geste
PREFIXES_ADMIN = ("/api/admin/", "/api/cron/")
NATURES = {"machine", "ecran", "a_couvrir"}
# Cliquet de la dette (15/12/2026 : 49 routes à couvrir). Le chiffre ne fait que baisser : couvrir une route oblige à le baisser
# du même nombre, et une route neuve ne s'exempte jamais en « a_couvrir ». Le garde exige l'égalité exacte.
DETTE_PLAFOND = 0
PLANCHER_ROUTES = 150
PLANCHER_OUTILS = 4


def non_abouti(msg: str):
    print(f"NON ABOUTI : {msg}")
    sys.exit(2)


# ── Extracteur Next.js (app router). Une brique commune aurait un extracteur par langage (Go mux.Handle, NestJS…). ──
def routes_nextjs(racine_app: str) -> dict[tuple[str, str], str]:
    trouvees: dict[tuple[str, str], str] = {}
    for dossier, _, fichiers in os.walk(racine_app):
        if "route.ts" not in fichiers:
            continue
        f = os.path.join(dossier, "route.ts")
        rel = os.path.relpath(dossier, racine_app).replace(os.sep, "/")
        chemin = "/" + "/".join(p for p in rel.split("/") if not (p.startswith("(") and p.endswith(")")))
        with open(f, encoding="utf-8") as h:
            src = h.read()
        meths = set(re.findall(r"export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b", src))
        meths |= set(re.findall(r"export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\b", src))
        meths |= {m for grp in re.findall(r"export\s*\{([^}]*)\}", src) for m in re.findall(r"\b(GET|POST|PUT|PATCH|DELETE)\b", grp)}
        for m in meths:
            trouvees[(m, chemin)] = os.path.relpath(f, RACINE)
    return trouvees


def outils_porte(fichier: str) -> list[dict]:
    """Outils servis par la porte MCP : les outils de la porte (`name:`) et ceux du Hub (`nom: 'hub.*'`). La description est la
    première `description:` qui suit le nom, chaîne simple ou double, éventuellement concaténée par `+`."""
    with open(fichier, encoding="utf-8") as h:
        src = h.read()
    litteral = r"""(?:'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")"""
    outils = []
    for m in re.finditer(r"\b(?:name|nom):\s*'((?:hub\.)?[a-z_]+)'", src):
        if m.group(1) == "veridian":
            continue
        suite = src[m.end(): m.end() + 4000]
        d = re.search(r"description:\s*(" + litteral + r"(?:\s*\+\s*" + litteral + r")*)", suite)
        prochain = re.search(r"\b(?:name|nom):\s*'", suite)
        texte = ""
        if d and not (prochain and prochain.start() < d.start()):
            texte = "".join(x[1:-1].replace("\\'", "'").replace('\\"', '"') for x in re.findall(litteral, d.group(1)))
        outils.append({"nom": m.group(1), "description": texte})
    return outils


def registre(cmd: list[str], quoi: str) -> dict:
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, timeout=60, cwd=RACINE)
    except (OSError, subprocess.TimeoutExpired) as e:
        non_abouti(f"registre {quoi} illisible ({e})")
    if p.returncode != 0:
        non_abouti(f"registre {quoi} illisible (code {p.returncode}) : {p.stderr.strip()[:200]}")
    try:
        return json.loads(p.stdout)
    except ValueError:
        non_abouti(f"registre {quoi} : sortie qui n'est pas du JSON")


def lire_exemptions(fichier: str) -> tuple[dict[tuple[str, str], tuple[str, str]], list[str]]:
    exemptions: dict[tuple[str, str], tuple[str, str]] = {}
    fautes = []
    with open(fichier, encoding="utf-8") as h:
        for n, ligne in enumerate(h, 1):
            ligne = ligne.rstrip("\n")
            if not ligne.strip() or ligne.startswith("#"):
                continue
            cols = ligne.split("\t")
            if len(cols) != 4 or cols[0] not in METHODES or cols[2] not in NATURES or not cols[3].strip():
                fautes.append(f"cli/exemptions.tsv:{n} : méthode, route, nature ({'|'.join(sorted(NATURES))}) et motif attendus")
                continue
            if (cols[0], cols[1]) in exemptions:
                fautes.append(f"cli/exemptions.tsv:{n} : {cols[0]} {cols[1]} exemptée deux fois")
            exemptions[(cols[0], cols[1])] = (cols[2], cols[3].strip())
    return exemptions, fautes


def generer(routes, hub, veridian, exemptions, outils) -> str:
    par_route: dict[tuple[str, str], list[str]] = {}
    for c in hub["commandes"]:
        for m, ch in c["routes"]:
            par_route.setdefault((m, ch), []).append(f"hub {c['nom']}")
    for c in veridian["commandes"]:
        for m, ch in c["routes"]:
            par_route.setdefault((m, ch), []).append(f"veridian {c['nom']}")
    natures = {n: sum(1 for k in routes if k not in par_route and exemptions.get(k, ("",))[0] == n) for n in NATURES}
    nc = sum(1 for k in routes if k in par_route)
    L = ["# Hub : référence d'API et des deux CLI", "",
         "> Généré par `python3 scripts/ci/api-reference.py --ecrire` depuis le code (routes, registres des deux CLI, outils de la porte MCP,",
         "> `cli/exemptions.tsv`). Ne pas éditer à la main : le push est refusé si ce fichier diffère de ce que l'on régénère.", "",
         f"**{len(routes)} routes** : {nc} par une commande, {natures['ecran']} écran, {natures['machine']} machine, "
         f"**{natures['a_couvrir']} à couvrir** (dette du 15/12/2026, ne fait que baisser).", "",
         "## Deux CLI", "",
         "| | `hub` (Veridian, admin) | `veridian` (client) |", "|---|---|---|",
         "| Qui | l'opérateur Veridian, sur le bastion | une personne, un script ou son IA, sur sa machine |",
         "| Où vit le code | `cli/hub` (Python) ; `~/.claude/skills/hub-admin/bin/hub` le lance | `public/cli/veridian.mjs`, servi à `/cli/veridian.mjs` |",
         "| Authentification | `x-admin-secret` lu dans `~/credentials` | `veridian login` (device flow), jeton rangé en 600 |",
         "| Portée | toute la plateforme | ses organisations, selon son rôle ; les apps par la porte MCP |",
         "| Refus | — | aucune route d'administration n'est citée (le garde refuse le push) |", "",
         "Installer le client : `mkdir -p ~/.local/bin && curl -fsSL https://app.veridian.site/cli/veridian.mjs -o ~/.local/bin/veridian && chmod +x ~/.local/bin/veridian`.",
         "Codes de sortie des deux : 0 fait, 1 refusé, 2 erreur ou non abouti.", ""]
    for titre, reg, prefixe in (("Commandes `hub`", hub, "hub"), ("Commandes `veridian`", veridian, "veridian")):
        L += [f"## {titre}", "", "| Commande | Ce qu'elle fait | Routes |", "|---|---|---|"]
        for c in sorted(reg["commandes"], key=lambda c: c["nom"]):
            r = "<br>".join(f"`{m} {ch}`" for m, ch in c["routes"]) or ("outil `" + c["outil"] + "` de la porte" if c.get("outil") else "—")
            L.append(f"| `{prefixe} {c['nom']}` | {c['aide'].replace('|', '/')} | {r} |")
        L.append("")
    L += ["## Routes HTTP", "", "| Méthode | Route | Fichier | Couverte par |", "|---|---|---|---|"]
    for (m, ch) in sorted(routes, key=lambda k: (k[1], k[0])):
        if (m, ch) in par_route:
            couv = ", ".join(f"`{x}`" for x in sorted(set(par_route[(m, ch)])))
        else:
            n, motif = exemptions.get((m, ch), ("?", "?"))
            couv = {"ecran": "écran", "machine": "machine", "a_couvrir": "**à couvrir**"}.get(n, n) + " : " + motif.replace("|", "/")
        L.append(f"| {m} | `{ch}` | `{routes[(m, ch)]}` | {couv} |")
    L += ["", "## Outils de la porte MCP (`/api/mcp`)", "",
          "Les outils de chaque app passent par `veridian <app> <outil>` ; leur liste vit dans l'app et se lit par `veridian <app>`.", "",
          "| Outil | Description |", "|---|---|"]
    for o in sorted(outils, key=lambda o: o["nom"]):
        L.append(f"| `{o['nom']}` | {o['description'].replace('|', '/')} |")
    return "\n".join(L) + "\n"


def main():
    ecrire = "--ecrire" in sys.argv
    routes = routes_nextjs(os.environ.get("API_REF_APP", os.path.join(RACINE, "app")))
    if len(routes) < PLANCHER_ROUTES:
        non_abouti(f"extraction des routes suspecte ({len(routes)}, plancher {PLANCHER_ROUTES})")
    # Outils du Hub rangés dans lib/mcp/outils-hub/ (un fichier par domaine) : la porte les branche, la CLI les appelle.
    outils = outils_porte(os.path.join(RACINE, "lib", "mcp", "porte.ts"))
    # Outils du Hub rangés par domaine (lib/mcp/outils-hub/*.ts, 15/12) : la porte les branche, la liste vit là.
    for fichier in sorted(glob.glob(os.path.join(RACINE, "lib", "mcp", "outils-hub", "*.ts"))):
        outils += outils_porte(fichier)
    if len(outils) < PLANCHER_OUTILS:
        non_abouti(f"extraction des outils de la porte suspecte ({len(outils)}, plancher {PLANCHER_OUTILS})")
    hub = registre([sys.executable, os.path.join(RACINE, "cli", "hub"), "__couverture"], "du CLI hub")
    veridian = registre(["node", os.path.join(RACINE, "public", "cli", "veridian.mjs"), "__couverture"], "du CLI veridian")
    exemptions, fautes = lire_exemptions(os.path.join(RACINE, "cli", "exemptions.tsv"))

    noms_hub = {c["nom"] for c in hub["commandes"]}
    for n in sorted(set(hub["sous_commandes"]) - noms_hub):
        fautes.append(f"sous-commande hub « {n} » absente du registre COUVERTURE (cli/hub)")
    for n in hub.get("registre_sans_commande", []):
        fautes.append(f"registre COUVERTURE : « {n} » n'est pas une sous-commande de hub")
    noms_outils = {o["nom"] for o in outils}
    couvertes: dict[tuple[str, str], list[str]] = {}
    for reg, cli in ((hub, "hub"), (veridian, "veridian")):
        for c in reg["commandes"]:
            if not c["aide"].strip():
                fautes.append(f"commande {cli} {c['nom']} sans aide")
            if c.get("outil") and c["outil"] not in noms_outils:
                fautes.append(f"commande {cli} {c['nom']} : l'outil {c['outil']} n'existe plus dans la porte (lib/mcp/porte.ts)")
            for m, ch in c["routes"]:
                couvertes.setdefault((m, ch), []).append(f"{cli} {c['nom']}")
                if (m, ch) not in routes:
                    fautes.append(f"commande {cli} {c['nom']} : la route {m} {ch} n'existe pas dans le code")
                if c.get("mode", reg.get("mode")) != "admin" and ch.startswith(PREFIXES_ADMIN):
                    fautes.append(f"FUITE : la commande client « {cli} {c['nom']} » cite une route d'administration ({m} {ch})")
    for k in sorted(routes, key=lambda k: (k[1], k[0])):
        if k not in couvertes and k not in exemptions:
            fautes.append(f"route sans commande ni exemption motivée : {k[0]} {k[1]} ({routes[k]}) : une commande dans cli/hub ou public/cli/veridian.mjs")
    for k, (n, _) in exemptions.items():
        if k not in routes:
            fautes.append(f"exemption d'une route qui n'existe plus : {k[0]} {k[1]} (cli/exemptions.tsv)")
        elif k in couvertes:
            fautes.append(f"exemption inutile, la route est couverte par {', '.join(couvertes[k])} : {k[0]} {k[1]} (retirer la ligne de cli/exemptions.tsv)")
    dette = sum(1 for k, (n, _) in exemptions.items() if n == "a_couvrir" and k in routes and k not in couvertes)
    if dette > DETTE_PLAFOND:
        fautes.append(f"dette nouvelle : {dette} routes « a_couvrir » pour un plafond de {DETTE_PLAFOND}. Une route neuve a sa commande, jamais une exemption a_couvrir")
    elif dette < DETTE_PLAFOND:
        fautes.append(f"dette remboursée ({dette} < {DETTE_PLAFOND}) : baisser DETTE_PLAFOND à {dette} dans scripts/ci/api-reference.py (cliquet)")
    for o in outils:
        if not o["description"].strip():
            fautes.append(f"outil de la porte sans description : {o['nom']}")

    attendu = generer(routes, hub, veridian, exemptions, outils)
    if ecrire:
        os.makedirs(os.path.dirname(DOC), exist_ok=True)
        with open(DOC, "w", encoding="utf-8") as h:
            h.write(attendu)
        print(f"écrit {os.path.relpath(DOC, RACINE)}")
    else:
        try:
            with open(DOC, encoding="utf-8") as h:
                actuel = h.read()
        except OSError:
            actuel = ""
        if actuel != attendu:
            fautes.append("docs/API.md n'est pas à jour : python3 scripts/ci/api-reference.py --ecrire")
    if fautes:
        print("ROUGE : API, CLI et doc divergent")
        for f in fautes:
            print("  - " + f)
        sys.exit(1)
    nc = sum(1 for k in routes if k in couvertes)
    print(f"VERT : {len(routes)} routes ({nc} par une commande, {len(routes) - nc - dette} écran ou machine motivés, {dette} à couvrir), "
          f"{len(hub['commandes'])} commandes hub, {len(veridian['commandes'])} commandes veridian, {len(outils)} outils de la porte, "
          "aucune fuite admin vers client, docs/API.md à jour")


if __name__ == "__main__":
    main()
