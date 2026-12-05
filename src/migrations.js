const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const { db } = require("./db");

async function runMigrations() {
  if (db.client === "postgres") {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        ran_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  } else {
    await db.exec(`
      CREATE TABLE IF NOT EXISTS _migrations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL UNIQUE,
        ran_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
  }

  const migrationsDir = path.join(__dirname, "migrations");
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(`.${db.client}.sql`))
    .sort();

  for (const file of files) {
    const exists = await db.get("SELECT 1 FROM _migrations WHERE name = $1", [file]);
    if (exists) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, file), "utf8");
    await db.exec(sql);
    await db.run("INSERT INTO _migrations (name) VALUES ($1)", [file]);
  }
}

async function seedDefaults() {
  const categoryRows = [
    ["Spese per le famiglie", "uscita"],
    ["Acquisto materiale", "uscita"],
    ["Donazioni", "uscita"],
    ["Spese di trasporto", "uscita"],
    ["Spese varie", "uscita"],
    ["8x1000", "entrata"],
    ["Donazioni", "entrata"],
  ];
  for (const row of categoryRows) {
    await db.run(
      "INSERT INTO categories (name, kind) VALUES ($1, $2) ON CONFLICT (kind, name) DO NOTHING",
      row
    );
  }
  await db.run(
    "INSERT INTO bank_snapshots (as_of_date, amount_cents, note) VALUES ($1, $2, $3) ON CONFLICT (as_of_date) DO NOTHING",
    ["2027-01-01", 0, "Snapshot iniziale"]
  );
  await db.run(
    "INSERT INTO bank_snapshots (as_of_date, amount_cents, note) VALUES ($1, $2, $3) ON CONFLICT (as_of_date) DO NOTHING",
    ["2027-12-31", 0, "Snapshot finale"]
  );

  const isProduction = process.env.NODE_ENV === "production";
  if (isProduction) {
    if (!process.env.MODIFICA_PASSWORD || !process.env.CONSULTAZIONE_PASSWORD) {
      throw new Error(
        "In produzione impostare MODIFICA_PASSWORD e CONSULTAZIONE_PASSWORD prima del seed."
      );
    }
  }
  const modifyPassword = process.env.MODIFICA_PASSWORD || "modifica123";
  const consultPassword =
    process.env.CONSULTAZIONE_PASSWORD || "consultazione123";
  await db.run(
    "INSERT INTO users (username, role, password_hash) VALUES ($1, $2, $3) ON CONFLICT (username) DO NOTHING",
    ["operatore", "modifica", bcrypt.hashSync(modifyPassword, 10)]
  );
  await db.run(
    "INSERT INTO users (username, role, password_hash) VALUES ($1, $2, $3) ON CONFLICT (username) DO NOTHING",
    ["consultazione", "consultazione", bcrypt.hashSync(consultPassword, 10)]
  );
  await db.run(
    "INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING",
    ["working_year", "2027"]
  );
}

module.exports = {
  runMigrations,
  seedDefaults,
};
