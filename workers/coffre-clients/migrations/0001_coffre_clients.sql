-- Coffre clients (VER-284, séparation de la clé et du chiffré). Schéma initial, D1.
-- Aucune valeur en clair : `scelle` est un scellé v3 produit par le Worker, `empreinte` un HMAC keyed.
CREATE TABLE IF NOT EXISTS secrets (
  id TEXT PRIMARY KEY,
  org TEXT NOT NULL,
  nom TEXT NOT NULL,
  genre TEXT NOT NULL,
  app TEXT,
  scelle TEXT NOT NULL,
  empreinte TEXT NOT NULL,
  fin TEXT NOT NULL,
  cree_le TEXT NOT NULL,
  tourne_le TEXT,
  dernier_usage TEXT,
  auteur TEXT NOT NULL,
  UNIQUE (org, nom)
);
CREATE INDEX IF NOT EXISTS secrets_org_app ON secrets (org, app);

-- Journal : qui, quand, quelle organisation, quel nom, quelle app, quelle action. Jamais de valeur.
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quand TEXT NOT NULL,
  qui TEXT NOT NULL,
  org TEXT NOT NULL,
  nom TEXT,
  app TEXT,
  action TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_org_quand ON audit (org, quand);

-- Lectures de valeur par organisation et par heure (alerte de volume).
CREATE TABLE IF NOT EXISTS compteurs_lecture (
  org TEXT NOT NULL,
  heure TEXT NOT NULL,
  lectures INTEGER NOT NULL DEFAULT 0,
  alerte_le TEXT,
  PRIMARY KEY (org, heure)
);
