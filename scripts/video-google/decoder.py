#!/usr/bin/env python3
"""Décode les lignes « @@VID <nom> <base64> » d'une sortie de sequences.mjs vers un dossier (VER-296). Écrit aussi les @@ECHEC."""
import base64
import pathlib
import sys

if len(sys.argv) != 3:
    sys.exit("usage : decoder.py <sortie.txt> <dossier>")
sortie, dossier = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])
dossier.mkdir(parents=True, exist_ok=True)
n = 0
for ligne in sortie.read_text(errors="replace").splitlines():
    if ligne.startswith("@@ECHEC"):
        print(ligne)
    if not ligne.startswith("@@VID "):
        continue
    _, nom, b64 = ligne.split(" ", 2)
    (dossier / pathlib.Path(nom).name).write_bytes(base64.b64decode(b64))
    print(f"écrit {dossier / pathlib.Path(nom).name}")
    n += 1
sys.exit(0 if n else 1)
