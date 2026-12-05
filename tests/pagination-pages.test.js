const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { loginAs } = require("./helpers/auth");

const dbPath = path.join(os.tmpdir(), `sv-pagination-test-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped } = require("../src/server");
// eslint-disable-next-line global-require
const { db } = require("../src/db");

describe("list page pagination", () => {
  let familyId;
  let categoryId;

  beforeAll(async () => {
    await ensureBootstrapped();

    const category = await db.get(
      "SELECT id FROM categories WHERE kind = $1 ORDER BY id LIMIT 1",
      ["uscita"]
    );
    categoryId = Number(category.id);

    for (let i = 1; i <= 30; i += 1) {
      const month = i <= 15 ? "01" : "02";
      const day = String(((i - 1) % 15) + 1).padStart(2, "0");
      await db.run(
        `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          `Movimento ${String(i).padStart(2, "0")}`,
          "uscita",
          categoryId,
          `2027-${month}-${day}`,
          `Desc ${i}`,
          1000 + i,
        ]
      );
    }

    for (let i = 1; i <= 28; i += 1) {
      await db.run("INSERT INTO families (name, notes) VALUES ($1, $2)", [
        `Famiglia Pag ${String(i).padStart(2, "0")}`,
        "",
      ]);
    }

    const family = await db.get(
      "SELECT id FROM families WHERE name = $1",
      ["Famiglia Pag 01"]
    );
    familyId = Number(family.id);

    for (let i = 1; i <= 30; i += 1) {
      const month = i <= 15 ? "03" : "04";
      const day = String(((i - 1) % 15) + 1).padStart(2, "0");
      await db.run(
        `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          familyId,
          1500 + i,
          `2027-${month}-${day}`,
          `Spesa famiglia ${String(i).padStart(2, "0")}`,
          categoryId,
        ]
      );
    }

    for (let i = 1; i <= 26; i += 1) {
      const year = 2028 + Math.floor((i - 1) / 12);
      const month = String(((i - 1) % 12) + 1).padStart(2, "0");
      await db.run(
        `INSERT INTO bank_snapshots (as_of_date, amount_cents, note)
         VALUES ($1, $2, $3)
         ON CONFLICT(as_of_date) DO UPDATE SET amount_cents = excluded.amount_cents, note = excluded.note`,
        [`${year}-${month}-15`, 5000 + i, `Snap ${i}`]
      );
    }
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

  it("paginates movimenti with Italian controls and page links", async () => {
    const agent = await loginConsultazione();
    const page1 = await agent.get("/movimenti").expect(200);
    expect(page1.text).toContain("Pagina 1 di 2");
    expect(page1.text).toContain("Successiva");
    expect(page1.text).toContain('href="/movimenti?page=2"');
    // ORDER BY event_date DESC: newest first (Movimento 30..06 on page 1).
    expect(page1.text).toContain("Movimento 30");
    expect(page1.text).toContain("Movimento 06");
    expect(page1.text).not.toContain("Movimento 05");

    const page2 = await agent.get("/movimenti?page=2").expect(200);
    expect(page2.text).toContain("Pagina 2 di 2");
    expect(page2.text).toContain("Precedente");
    expect(page2.text).toContain('href="/movimenti"');
    expect(page2.text).toContain("Movimento 05");
    expect(page2.text).toContain("Movimento 01");
    expect(page2.text).not.toContain("Movimento 30");
  });

  it("paginates famiglie balances and expenses while preserving sibling page params", async () => {
    const agent = await loginConsultazione();
    const page1 = await agent.get("/famiglie").expect(200);
    expect(page1.text).toContain("Pagina 1 di 2");
    expect(page1.text).toContain("balances_page=2");
    expect(page1.text).toContain('href="/famiglie?page=2"');

    const expensesPage2 = await agent.get("/famiglie?page=2").expect(200);
    expect(expensesPage2.text).toContain("Spesa famiglia 01");
    expect(expensesPage2.text).toContain("balances_page=2");

    const balancesPage2 = await agent
      .get("/famiglie?balances_page=2&page=2")
      .expect(200);
    expect(balancesPage2.text).toContain("Famiglia Pag 28");
    expect(balancesPage2.text).toContain("page=2");
  });

  it("paginates family scheda expenses and preserves year across pages", async () => {
    const agent = await loginConsultazione();
    const page1 = await agent
      .get(`/famiglie/${familyId}/report?year=2027`)
      .expect(200);
    expect(page1.text).toContain("Pagina 1 di 2");
    expect(page1.text).toContain(
      `href="/famiglie/${familyId}/report?year=2027&amp;page=2"`
    );
    // ORDER BY event_date ASC: oldest first (01..25 on page 1).
    expect(page1.text).toContain("Spesa famiglia 01");
    expect(page1.text).toContain("Spesa famiglia 25");
    expect(page1.text).not.toContain("Spesa famiglia 26");

    const page2 = await agent
      .get(`/famiglie/${familyId}/report?year=2027&page=2`)
      .expect(200);
    expect(page2.text).toContain("Pagina 2 di 2");
    expect(page2.text).toContain("Spesa famiglia 26");
    expect(page2.text).toContain("Spesa famiglia 30");
    // Totale anno intero (non solo pagina): sum(1501..1530) = 45465 cents.
    expect(page2.text).toContain("454.65 €");
  });

  it("keeps family export unpaginated", async () => {
    const agent = await loginConsultazione();
    const response = await agent
      .get(`/famiglie/${familyId}/report/esporta?year=2027`)
      .expect(200);
    expect(response.text).toContain("Spesa famiglia 01");
    expect(response.text).toContain("Spesa famiglia 30");
    expect(response.text).not.toContain("Pagina 1 di");
  });

  it("paginates categorie and snapshot lists", async () => {
    const agent = await loginConsultazione();

    for (let i = 1; i <= 25; i += 1) {
      await db.run(
        "INSERT INTO categories (name, kind) VALUES ($1, $2) ON CONFLICT (kind, name) DO NOTHING",
        [`Cat Extra ${String(i).padStart(2, "0")}`, "uscita"]
      );
    }

    const categories = await agent.get("/categorie").expect(200);
    expect(categories.text).toContain("Pagina 1 di");
    expect(categories.text).toContain("Successiva");

    const snapshots = await agent.get("/snapshot-banca").expect(200);
    expect(snapshots.text).toContain("Pagina 1 di 2");
    expect(snapshots.text).toContain('href="/snapshot-banca?page=2"');
  });

  it("paginates dashboard family balances preserving year", async () => {
    const agent = await loginConsultazione();
    const response = await agent.get("/?year=2027").expect(200);
    expect(response.text).toContain("Pagina 1 di 2");
    expect(response.text).toContain('href="/?year=2027&amp;page=2"');
  });
});
