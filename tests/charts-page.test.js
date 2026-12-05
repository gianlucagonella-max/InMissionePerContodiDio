const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { loginAs } = require("./helpers/auth");

const dbPath = path.join(os.tmpdir(), `sv-charts-page-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped } = require("../src/server");
// eslint-disable-next-line global-require
const { db } = require("../src/db");

describe("grafici page and chart embeds", () => {
  let familyId;
  let otherFamilyId;

  beforeAll(async () => {
    await ensureBootstrapped();

    const uscitaCategory = await db.get(
      "SELECT id FROM categories WHERE kind = $1 AND name = $2",
      ["uscita", "Acquisto materiale"]
    );
    const familyAidCategory = await db.get(
      "SELECT id FROM categories WHERE kind = $1 AND name = $2",
      ["uscita", "Spese per le famiglie"]
    );

    await db.run("INSERT INTO families (name, notes) VALUES ($1, $2)", [
      "Famiglia Chart A",
      "",
    ]);
    await db.run("INSERT INTO families (name, notes) VALUES ($1, $2)", [
      "Famiglia Chart B",
      "",
    ]);
    const familyA = await db.get("SELECT id FROM families WHERE name = $1", [
      "Famiglia Chart A",
    ]);
    const familyB = await db.get("SELECT id FROM families WHERE name = $1", [
      "Famiglia Chart B",
    ]);
    familyId = Number(familyA.id);
    otherFamilyId = Number(familyB.id);

    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      ["Materiale ufficio", "uscita", uscitaCategory.id, "2027-03-10", "", 15000]
    );
    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        "Aiuto generico",
        "uscita",
        familyAidCategory.id,
        "2027-03-11",
        "non deve entrare nello stack",
        9000,
      ]
    );
    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [familyId, 10000, "2027-02-01", "Supporto A", uscitaCategory.id]
    );
    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [otherFamilyId, 20000, "2027-04-01", "Supporto B", uscitaCategory.id]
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

  it("renders Grafici page with stack + donut and year filter", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "consultazione", "consultazione123");

    const response = await agent.get("/grafici?year=2027").expect(200);
    expect(response.text).toContain("Grafici");
    expect(response.text).toContain('name="year"');
    expect(response.text).toContain("Uscite mensili per categoria");
    expect(response.text).toContain("Ripartizione spesa famiglie");
    expect(response.text).toContain('id="chart-stack-data"');
    expect(response.text).toContain('id="chart-donut-data"');
    expect(response.text).toContain("Spese famiglie");
    expect(response.text).toContain("Acquisto materiale");
    expect(response.text).toContain("Famiglia Chart A");
    expect(response.text).toContain("Famiglia Chart B");
    expect(response.text).toContain("/vendor/chart.umd.js");
    expect(response.text).toContain("/js/charts-render.js");
    expect(response.text).toContain('href="/grafici"');
  });

  it("embeds both charts in general export report", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "consultazione", "consultazione123");
    const response = await agent.get("/report/esporta?year=2027").expect(200);
    expect(response.text).toContain("Uscite mensili per categoria");
    expect(response.text).toContain("Ripartizione spesa famiglie");
    expect(response.text).toContain('id="chart-stack-canvas"');
    expect(response.text).toContain('id="chart-donut-canvas"');
  });

  it("embeds donut only on family scheda and family export", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "consultazione", "consultazione123");

    const scheda = await agent
      .get(`/famiglie/${familyId}/report?year=2027`)
      .expect(200);
    expect(scheda.text).toContain("Ripartizione spesa famiglie");
    expect(scheda.text).toContain('id="chart-donut-canvas"');
    expect(scheda.text).not.toContain("Uscite mensili per categoria");
    expect(scheda.text).not.toContain('id="chart-stack-canvas"');
    // Context donut includes all families
    expect(scheda.text).toContain("Famiglia Chart B");

    const exportPage = await agent
      .get(`/famiglie/${familyId}/report/esporta?year=2027`)
      .expect(200);
    expect(exportPage.text).toContain("Ripartizione spesa famiglie");
    expect(exportPage.text).toContain('id="chart-donut-canvas"');
    expect(exportPage.text).not.toContain("Uscite mensili per categoria");
  });

  it("serves vendored Chart.js under CSP self", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "consultazione", "consultazione123");
    await agent.get("/vendor/chart.umd.js").expect(200);
    await agent.get("/vendor/chartjs-plugin-datalabels.min.js").expect(200);
    await agent.get("/js/charts-render.js").expect(200);
  });
});
