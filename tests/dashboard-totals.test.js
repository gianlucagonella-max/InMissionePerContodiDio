const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");

const dbPath = path.join(os.tmpdir(), `sv-dashboard-totals-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped } = require("../src/server");
// eslint-disable-next-line global-require
const { db } = require("../src/db");

describe("dashboard totals", () => {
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
      "Famiglia Dashboard",
      "",
    ]);
    const family = await db.get("SELECT id FROM families WHERE name = $1", [
      "Famiglia Dashboard",
    ]);

    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      ["Offerta", "entrata", entrataCategory.id, "2027-04-01", "", 50000]
    );
    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      ["Spesa", "uscita", uscitaCategory.id, "2027-04-02", "", 15000]
    );
    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [family.id, 17500, "2027-04-03", "Aiuto", uscitaCategory.id]
    );
    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      ["Offerta 2028", "entrata", entrataCategory.id, "2028-05-01", "", 90000]
    );
  });

  afterAll(() => {
    [dbPath, `${dbPath}-shm`, `${dbPath}-wal`].forEach((file) => {
      try {
        fs.unlinkSync(file);
      } catch (_) {
        // ignore
      }
    });
  });

  it("includes spese famiglie in uscite and saldo", async () => {
    const agent = request.agent(app);
    await agent
      .post("/login")
      .type("form")
      .send({ username: "consultazione", password: "consultazione123" })
      .expect(302);

    const response = await agent.get("/?year=2027").expect(200);

    expect(response.text).toContain("di cui spese famiglie");
    // Entrate 500.00; uscite 150.00 + 175.00 = 325.00; saldo 175.00
    expect(response.text).toContain("500.00 €");
    expect(response.text).toContain("325.00 €");
    expect(response.text).toContain("175.00 €");
  });

  it("scopes dashboard totals to the selected year", async () => {
    const agent = request.agent(app);
    await agent
      .post("/login")
      .type("form")
      .send({ username: "consultazione", password: "consultazione123" })
      .expect(302);

    const response = await agent.get("/?year=2028").expect(200);
    expect(response.text).toContain("900.00 €");
    expect(response.text).not.toContain("500.00 €");
    expect(response.text).not.toContain("325.00 €");
  });
});
