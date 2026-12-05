const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { loginAs } = require("./helpers/auth");

const dbPath = path.join(os.tmpdir(), `sv-export-test-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped } = require("../src/server");
// eslint-disable-next-line global-require
const { db } = require("../src/db");

describe("export report", () => {
  beforeAll(async () => {
    await ensureBootstrapped();

    const entrataCategory = await db.get(
      "SELECT id FROM categories WHERE kind = $1 ORDER BY id LIMIT 1",
      ["entrata"]
    );
    const uscitaCategory = await db.get(
      "SELECT id FROM categories WHERE kind = $1 ORDER BY id LIMIT 1",
      ["uscita"]
    );

    await db.run("INSERT INTO families (name, notes) VALUES ($1, $2)", [
      "Famiglia Test Export",
      "",
    ]);
    const family = await db.get("SELECT id FROM families WHERE name = $1", [
      "Famiglia Test Export",
    ]);

    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      ["Offerta domenicale", "entrata", entrataCategory.id, "2027-03-10", "Messa", 50000]
    );
    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      ["Spesa alimenti", "uscita", uscitaCategory.id, "2027-03-12", "Pacchi viveri", 15000]
    );
    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [family.id, 10000, "2027-02-01", "Supporto mensile", uscitaCategory.id]
    );
    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [family.id, 7500, "2027-08-11", "Sostegno straordinario", uscitaCategory.id]
    );
    await db.run(
      `INSERT INTO bank_snapshots (as_of_date, amount_cents, note)
       VALUES ($1, $2, $3)
       ON CONFLICT(as_of_date) DO UPDATE
       SET amount_cents = excluded.amount_cents, note = excluded.note`,
      ["2027-01-01", 120000, "Apertura anno"]
    );
    await db.run(
      `INSERT INTO bank_snapshots (as_of_date, amount_cents, note)
       VALUES ($1, $2, $3)
       ON CONFLICT(as_of_date) DO UPDATE
       SET amount_cents = excluded.amount_cents, note = excluded.note`,
      ["2027-12-31", 155000, "Chiusura anno"]
    );
  });

  afterAll(() => {
    const artifacts = [dbPath, `${dbPath}-shm`, `${dbPath}-wal`];
    artifacts.forEach((file) => {
      try {
        fs.unlinkSync(file);
      } catch (_) {
        // ignore
      }
    });
  });

  it("renders printable report with logo and key sections", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "consultazione", "consultazione123");

    const response = await agent.get("/report/esporta?year=2027").expect(200);

    expect(response.text).toContain("src=\"/Logo-SSVP.png\"");
    expect(response.text).toContain("Anno di riferimento: <strong>2027</strong>");
    expect(response.text).toContain("Totale entrate");
    expect(response.text).toContain("Totale uscite");
    expect(response.text).toContain("Saldo finale");
    expect(response.text).toContain("di cui spese famiglie");
    expect(response.text).toContain("2027-01-01");
    expect(response.text).toContain("2027-12-31");
    expect(response.text).toContain("Spese per famiglie");
    expect(response.text).toContain("Famiglia Test Export");
    expect(response.text).toContain("Supporto mensile");
    expect(response.text).toContain("Sostegno straordinario");
    // Entrate 500.00; uscite movimenti 150.00 + spese famiglie 175.00 = 325.00; saldo 175.00
    expect(response.text).toContain("500.00 €");
    expect(response.text).toContain("325.00 €");
    expect(response.text).toContain("175.00 €");
    expect(response.text).toContain("Tabella movimenti");
    expect(response.text).toContain("Offerta domenicale");
    expect(response.text).toContain("Spesa alimenti");
    expect(response.text).toContain("Uscite mensili per categoria");
    expect(response.text).toContain("Ripartizione spesa famiglie");
    expect(response.text).toContain("/vendor/chart.umd.js");
  });
});
