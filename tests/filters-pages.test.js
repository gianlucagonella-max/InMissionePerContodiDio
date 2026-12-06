const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { loginAs } = require("./helpers/auth");

const dbPath = path.join(os.tmpdir(), `sv-filters-test-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped } = require("../src/server");
// eslint-disable-next-line global-require
const { db } = require("../src/db");

describe("list page column filters", () => {
  let familyId;
  let categoryId;
  let categoryName;

  beforeAll(async () => {
    await ensureBootstrapped();

    const category = await db.get(
      "SELECT id, name FROM categories WHERE kind = $1 ORDER BY id LIMIT 1",
      ["uscita"]
    );
    categoryId = Number(category.id);
    categoryName = category.name;

    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      ["Pane quotidiano", "uscita", categoryId, "2027-03-10", "Spesa pane", 1500]
    );
    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      ["Offerta", "entrata", categoryId, "2027-04-01", "Colletta", 5000]
    );

    // Seed enough rows so unfiltered pagination would still matter, then filter to one page.
    for (let i = 1; i <= 30; i += 1) {
      await db.run(
        `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          `Altro ${String(i).padStart(2, "0")}`,
          "uscita",
          categoryId,
          `2027-05-${String(((i - 1) % 28) + 1).padStart(2, "0")}`,
          `Desc ${i}`,
          100 + i,
        ]
      );
    }

    await db.run("INSERT INTO families (name, notes) VALUES ($1, $2)", [
      "Famiglia Filtro",
      "",
    ]);
    await db.run("INSERT INTO families (name, notes) VALUES ($1, $2)", [
      "Altra Casa",
      "",
    ]);
    const family = await db.get("SELECT id FROM families WHERE name = $1", [
      "Famiglia Filtro",
    ]);
    familyId = Number(family.id);
    const other = await db.get("SELECT id FROM families WHERE name = $1", [
      "Altra Casa",
    ]);

    for (let i = 1; i <= 30; i += 1) {
      await db.run(
        `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          familyId,
          1000 + i,
          `2027-06-${String(((i - 1) % 28) + 1).padStart(2, "0")}`,
          `Spesa filtro ${String(i).padStart(2, "0")}`,
          categoryId,
        ]
      );
    }
    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [Number(other.id), 9999, "2027-07-01", "Spesa altra", categoryId]
    );

    await db.run(
      `INSERT INTO bank_snapshots (as_of_date, amount_cents, note)
       VALUES ($1, $2, $3)
       ON CONFLICT(as_of_date) DO UPDATE SET amount_cents = excluded.amount_cents, note = excluded.note`,
      ["2030-01-15", 12345, "Nota filtro speciale"]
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

  async function loginConsultazione() {
    const agent = request.agent(app);
    await loginAs(agent, "consultazione", "consultazione123");
    return agent;
  }

  it("filters movimenti server-side across the full list, not only the current page", async () => {
    const agent = await loginConsultazione();
    const page = await agent.get("/movimenti?q_name=Pane").expect(200);
    expect(page.text).toContain("Pane quotidiano");
    expect(page.text).not.toContain("Altro 01");
    expect(page.text).not.toContain("Offerta");
    expect(page.text).toContain('name="q_name"');
    expect(page.text).toContain("Filtra");
    expect(page.text).toContain("Azzera");
    // One match → no pagination controls.
    expect(page.text).not.toContain("Pagina 1 di");
  });

  it("filters movimenti by kind and preserves filters in pagination links", async () => {
    const agent = await loginConsultazione();
    // 30 "Altro" uscite + 1 Pane uscita = 31 uscite → 2 pages with filters.
    const page1 = await agent.get("/movimenti?q_kind=uscita").expect(200);
    expect(page1.text).toContain("Pagina 1 di 2");
    expect(page1.text).toContain("q_kind=uscita");
    expect(page1.text).toContain("page=2");
    expect(page1.text).not.toContain(">Offerta<");

    const page2 = await agent.get("/movimenti?q_kind=uscita&page=2").expect(200);
    expect(page2.text).toContain("Pagina 2 di 2");
    expect(page2.text).toContain("q_kind=uscita");
  });

  it("filters categorie and snapshot lists", async () => {
    const agent = await loginConsultazione();
    const categories = await agent
      .get(`/categorie?q_name=${encodeURIComponent(categoryName.slice(0, 3))}`)
      .expect(200);
    expect(categories.text).toContain(categoryName);
    expect(categories.text).toContain("Filtri attivi");

    const snapshots = await agent
      .get("/snapshot-banca?q_note=speciale")
      .expect(200);
    expect(snapshots.text).toContain("Nota filtro speciale");
    expect(snapshots.text).toContain("2030-01-15");
  });

  it("filters famiglie balances and expenses independently", async () => {
    const agent = await loginConsultazione();
    const balances = await agent.get("/famiglie?bq_name=Filtro").expect(200);
    expect(balances.text).toContain("Filtri attivi sui saldi");
    expect(balances.text).toContain('name="bq_name" value="Filtro"');
    expect(balances.text).toMatch(
      /<h3>Saldo famiglie[\s\S]*?<td>Famiglia Filtro<\/td>[\s\S]*?<h3>Storico spese/
    );
    expect(balances.text).not.toMatch(
      /<h3>Saldo famiglie[\s\S]*?<td>Altra Casa<\/td>[\s\S]*?<h3>Storico spese/
    );

    const expenses = await agent
      .get("/famiglie?eq_family=Filtro&eq_description=01")
      .expect(200);
    expect(expenses.text).toContain("Spesa filtro 01");
    expect(expenses.text).not.toContain("Spesa altra");
  });

  it("filters family scheda and applies the same filters to export", async () => {
    const agent = await loginConsultazione();
    const scheda = await agent
      .get(
        `/famiglie/${familyId}/report?year=2027&q_description=Spesa%20filtro%2001`
      )
      .expect(200);
    expect(scheda.text).toContain("Spesa filtro 01");
    expect(scheda.text).not.toContain("Spesa filtro 02");
    // Full-year saldo unchanged: sum(1001..1030) = 30465 cents = 304.65 €
    expect(scheda.text).toContain("304.65 €");
    expect(scheda.text).toMatch(/q_description=Spesa(?:\+|%20)filtro(?:\+|%20)01/);
    expect(scheda.text).toContain("/report/esporta");

    const exported = await agent
      .get(
        `/famiglie/${familyId}/report/esporta?year=2027&q_description=Spesa%20filtro%2001`
      )
      .expect(200);
    expect(exported.text).toContain("Elenco spese (filtrato)");
    expect(exported.text).toContain("Spesa filtro 01");
    expect(exported.text).not.toContain("Spesa filtro 02");
    expect(exported.text).toContain("304.65 €");
  });

  it("filters dashboard family balances while keeping year totals unfiltered", async () => {
    const agent = await loginConsultazione();
    const page = await agent.get("/?year=2027&q_name=Filtro").expect(200);
    expect(page.text).toContain("Famiglia Filtro");
    expect(page.text).not.toContain(">Altra Casa<");
    expect(page.text).toContain(
      "L'export annuale include sempre l'intero anno"
    );
  });
});
