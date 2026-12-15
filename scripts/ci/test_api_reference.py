#!/usr/bin/env python3
"""Le garde api-reference.py vu ROUGE sur chaque violation, puis vert sur le dépôt réel (un garde jamais vu échouer ne compte pas).
`python3 scripts/ci/test_api_reference.py` (pre-push et CI). Chaque cas travaille sur une copie : le dépôt n'est jamais touché."""
import os
import shutil
import subprocess
import sys
import tempfile
import unittest

RACINE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))


def copie():
    d = tempfile.mkdtemp(prefix="apiref-hub-")
    for x in ("app", "lib/mcp/porte.ts", "lib/mcp/outils-hub", "cli", "public/cli/veridian.mjs", "scripts/ci/api-reference.py", "docs/API.md"):
        s, t = os.path.join(RACINE, x), os.path.join(d, x)
        os.makedirs(os.path.dirname(t), exist_ok=True)
        (shutil.copytree if os.path.isdir(s) else shutil.copy)(s, t)
    return d


def jouer(d, *args):
    p = subprocess.run([sys.executable, os.path.join(d, "scripts/ci/api-reference.py"), *args], capture_output=True, text=True)
    return p.returncode, p.stdout


def remplacer(d, fichier, avant, apres):
    f = os.path.join(d, fichier)
    with open(f, encoding="utf-8") as h:
        s = h.read()
    assert avant in s, (fichier, avant)
    with open(f, "w", encoding="utf-8") as h:
        h.write(s.replace(avant, apres, 1))


class Garde(unittest.TestCase):
    def setUp(self):
        self.d = copie()

    def tearDown(self):
        shutil.rmtree(self.d)

    def test_vert_sur_le_depot(self):
        rc, out = jouer(self.d)
        self.assertEqual(rc, 0, out)

    def test_route_neuve_sans_commande(self):
        os.makedirs(os.path.join(self.d, "app/api/neuve"))
        with open(os.path.join(self.d, "app/api/neuve/route.ts"), "w") as f:
            f.write("export async function GET() {}\n")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("GET /api/neuve", out)

    def test_methode_neuve_sur_route_couverte(self):
        remplacer(self.d, "app/api/admin/list-tenants/route.ts", "export async function GET", "export async function DELETE() {}\nexport async function GET")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("DELETE /api/admin/list-tenants", out)

    def test_fuite_admin_vers_client(self):
        remplacer(self.d, "public/cli/veridian.mjs", "routes: [['GET', '/api/oauth/userinfo']]", "routes: [['GET', '/api/oauth/userinfo'], ['GET', '/api/admin/list-tenants']]")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("FUITE", out)

    def test_doc_en_retard(self):
        remplacer(self.d, "cli/exemptions.tsv", "sonde de vie (Traefik, Nomad)", "sonde de vie (motif changé)")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("docs/API.md", out)

    def test_route_disparue(self):
        shutil.rmtree(os.path.join(self.d, "app/api/admin/audit-log"))
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("/api/admin/audit-log", out)

    def test_sous_commande_hub_sans_registre(self):
        remplacer(self.d, "cli/hub", '    "mail-stats": [("GET", A + "mail-rate-limit/stats")],\n', "")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("mail-stats", out)

    def test_outil_de_la_porte_disparu(self):
        remplacer(self.d, "public/cli/veridian.mjs", "outil: 'hub.mon_compte'", "outil: 'hub.mon_compte_disparu'")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("hub.mon_compte_disparu", out)

    def test_outil_sans_description(self):
        remplacer(self.d, "lib/mcp/porte.ts", "description: 'Mon compte Veridian", "description: '', x: 'Mon compte Veridian")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("hub.mon_compte", out)

    def test_exemption_sans_motif(self):
        remplacer(self.d, "cli/exemptions.tsv", "GET\t/api/vivant\tmachine\tsonde de vie (Traefik, Nomad)", "GET\t/api/vivant\tmachine\t ")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("motif", out)

    def test_dette_nouvelle_refusee(self):
        os.makedirs(os.path.join(self.d, "app/api/neuve"))
        with open(os.path.join(self.d, "app/api/neuve/route.ts"), "w") as f:
            f.write("export async function GET() {}\n")
        with open(os.path.join(self.d, "cli/exemptions.tsv"), "a") as f:
            f.write("GET\t/api/neuve\ta_couvrir\tplus tard\n")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("dette nouvelle", out)

    def test_dette_remboursee_baisse_le_plafond(self):
        remplacer(self.d, "cli/exemptions.tsv", "GET\t/api/account/adresses\ta_couvrir", "GET\t/api/account/adresses\tecran")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("baisser DETTE_PLAFOND", out)

    def test_exemption_d_une_route_couverte(self):
        with open(os.path.join(self.d, "cli/exemptions.tsv"), "a") as f:
            f.write("GET\t/api/admin/list-tenants\tecran\tpar erreur\n")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 1, out)
        self.assertIn("exemption inutile", out)

    def test_registre_illisible_non_abouti(self):
        remplacer(self.d, "cli/hub", "def couverture(parser):", "def couverture(parser):\n    raise SystemExit(3)")
        rc, out = jouer(self.d)
        self.assertEqual(rc, 2, out)


if __name__ == "__main__":
    unittest.main(verbosity=1)
