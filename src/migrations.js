const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { db } = require("./db");

function runMigrations() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      ran_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const migrationsDir = path.join(__dirname, "migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const existsStmt = db.prepare("SELECT 1 FROM _migrations WHERE name = ?");
  const insertStmt = db.prepare("INSERT INTO _migrations (name) VALUES (?)");

  const tx = db.transaction(() => {
    for (const file of files) {
      if (existsStmt.get(file)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
      db.exec(sql);
      insertStmt.run(file);
    }
  });
  tx();
}

function seedDefaults() {
  const categoryRows = [
    ["Spese per le famiglie", "uscita"],
    ["Acquisto materiale", "uscita"],
    ["Donazioni", "uscita"],
    ["Spese di trasporto", "uscita"],
    ["Spese varie", "uscita"],
    ["8x1000", "entrata"],
    ["Donazioni", "entrata"],
  ];
  const categoryStmt = db.prepare(
    "INSERT OR IGNORE INTO categories (name, kind) VALUES (?, ?)"
  );
  for (const row of categoryRows) categoryStmt.run(...row);

  const snapshotStmt = db.prepare(
    "INSERT OR IGNORE INTO bank_snapshots (as_of_date, amount_cents, note) VALUES (?, ?, ?)"
  );
  snapshotStmt.run("2027-01-01", 0, "Snapshot iniziale");
  snapshotStmt.run("2027-12-31", 0, "Snapshot finale");

  const modifyPassword = process.env.MODIFICA_PASSWORD || "modifica123";
  const consultPassword =
    process.env.CONSULTAZIONE_PASSWORD || "consultazione123";
  const userStmt = db.prepare(
    "INSERT OR IGNORE INTO users (username, role, password_hash) VALUES (?, ?, ?)"
  );
  userStmt.run("operatore", "modifica", bcrypt.hashSync(modifyPassword, 10));
  userStmt.run(
    "consultazione",
    "consultazione",
    bcrypt.hashSync(consultPassword, 10)
  );

  const settingsStmt = db.prepare(
    "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)"
  );
  settingsStmt.run("working_year", "2027");
}

module.exports = {
  runMigrations,
  seedDefaults,
};
