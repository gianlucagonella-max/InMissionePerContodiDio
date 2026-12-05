const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { loginAs } = require("./helpers/auth");

const dbPath = path.join(os.tmpdir(), `sv-family-report-test-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped } = require("../src/server");
// eslint-disable-next-line global-require
const { db } = require("../src/db");

describe("family report", () => {
  let familyId;
  let otherFamilyId;

  beforeAll(async () => {
    await ensureBootstrapped();

    const uscitaCategory = await db.get(
      "SELECT id FROM categories WHERE kind = $1 ORDER BY id LIMIT 1",
      ["uscita"]
    );

    await db.run("INSERT INTO families (name, notes) VALUES ($1, $2)", [
      "Famiglia Bianchi",
      "Note di prova",
    ]);
    await db.run("INSERT INTO families (name, notes) VALUES ($1, $2)", [
      "Famiglia Verdi",
      "",
    ]);

    const family = await db.get("SELECT id FROM families WHERE name = $1", [
      "Famiglia Bianchi",
    ]);
    const otherFamily = await db.get("SELECT id FROM families WHERE name = $1", [
      "Famiglia Verdi",
    ]);
    familyId = Number(family.id);
    otherFamilyId = Number(otherFamily.id);

    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [familyId, 10000, "2027-02-01", "Supporto mensile", uscitaCategory.id]
    );
    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [familyId, 7500, "2027-08-11", "Sostegno straordinario", uscitaCategory.id]
    );
    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [familyId, 5000, "2026-12-15", "Spesa anno precedente", uscitaCategory.id]
    );
    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [otherFamilyId, 20000, "2027-04-01", "Spesa altra famiglia", uscitaCategory.id]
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

  async function loginConsultazione() {
    const agent = request.agent(app);
    await loginAs(agent, "consultazione", "consultazione123");
    return agent;
  }

  it("lists a Report action from Famiglie for each family", async () => {
    const agent = await loginConsultazione();
    const response = await agent.get("/famiglie").expect(200);
    expect(response.text).toContain(`href="/famiglie/${familyId}/report"`);
    expect(response.text).toContain(`href="/famiglie/${otherFamilyId}/report"`);
    expect(response.text).toContain(">Report</a>");
  });

  it("renders on-screen family report with identity, expenses and saldo", async () => {
    const agent = await loginConsultazione();
    const response = await agent
      .get(`/famiglie/${familyId}/report?year=2027`)
      .expect(200);

    expect(response.text).toContain("Scheda famiglia");
    expect(response.text).toContain("Famiglia Bianchi");
    expect(response.text).toContain("Note di prova");
    expect(response.text).toContain("Supporto mensile");
    expect(response.text).toContain("Sostegno straordinario");
    expect(response.text).not.toContain("Spesa anno precedente");
    expect(response.text).not.toContain("Spesa altra famiglia");
    // 100.00 + 75.00 = 175.00
    expect(response.text).toContain("175.00 €");
    expect(response.text).toContain(
      `/famiglie/${familyId}/report/esporta?year=2027`
    );
    expect(response.text).toContain('name="family_id"');
    expect(response.text).toContain(`value="${familyId}"`);
    expect(response.text).toContain(`value="${otherFamilyId}"`);
    expect(response.text).toContain("Famiglia Verdi");
    expect(response.text).toContain("Ripartizione spesa famiglie");
    expect(response.text).toContain('id="chart-donut-canvas"');
    expect(response.text).not.toContain("Uscite mensili per categoria");
  });

  it("switches family via selector hub and shows that family's saldo", async () => {
    const agent = await loginConsultazione();
    await agent
      .get(`/famiglie/report?family_id=${otherFamilyId}&year=2027`)
      .expect(302)
      .expect("Location", `/famiglie/${otherFamilyId}/report?year=2027`);

    const response = await agent
      .get(`/famiglie/${otherFamilyId}/report?year=2027`)
      .expect(200);

    expect(response.text).toContain("Famiglia Verdi");
    expect(response.text).toContain("Spesa altra famiglia");
    expect(response.text).toContain("200.00 €");
    expect(response.text).not.toContain("Supporto mensile");
    expect(response.text).toContain(
      `/famiglie/${otherFamilyId}/report/esporta?year=2027`
    );
  });

  it("renders printable single-family export with logo and totals", async () => {
    const agent = await loginConsultazione();
    const response = await agent
      .get(`/famiglie/${familyId}/report/esporta?year=2027`)
      .expect(200);

    expect(response.text).toContain('src="/Logo-SSVP.png"');
    expect(response.text).toContain("Scheda famiglia");
    expect(response.text).toContain("Famiglia Bianchi");
    expect(response.text).toContain("Anno di riferimento: <strong>2027</strong>");
    expect(response.text).toContain("Totale spese (saldo)");
    expect(response.text).toContain("175.00 €");
    expect(response.text).toContain("Supporto mensile");
    expect(response.text).toContain("Sostegno straordinario");
    expect(response.text).toContain("Ripartizione spesa famiglie");
    expect(response.text).toContain('id="chart-donut-canvas"');
    expect(response.text).not.toContain("Uscite mensili per categoria");
  });

  it("returns 404 for unknown family", async () => {
    const agent = await loginConsultazione();
    await agent.get("/famiglie/999999/report?year=2027").expect(404);
    await agent.get("/famiglie/999999/report/esporta?year=2027").expect(404);
  });

  it("filters expenses by selected year", async () => {
    const agent = await loginConsultazione();
    const response = await agent
      .get(`/famiglie/${familyId}/report?year=2026`)
      .expect(200);

    expect(response.text).toContain("Spesa anno precedente");
    expect(response.text).not.toContain("Supporto mensile");
    expect(response.text).toContain("50.00 €");
  });
});
