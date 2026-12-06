const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { loginAs, csrfFromPage } = require("./helpers/auth");

const dbPath = path.join(os.tmpdir(), `sv-dash-reflect-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped } = require("../src/server");
// eslint-disable-next-line global-require
const { db } = require("../src/db");

function cardAmount(html, title) {
  const re = new RegExp(
    `<h3>${title}</h3>\\s*<p>([^<]+)</p>`,
    "i"
  );
  const match = String(html).match(re);
  return match ? match[1].trim() : null;
}

describe("dashboard totals reflect edit/delete", () => {
  let catUscitaId;
  let catEntrataId;
  let movementUscitaId;
  let familyId;
  let expenseId;

  beforeAll(async () => {
    await ensureBootstrapped();
    const catUscita = await db.get(
      "SELECT id FROM categories WHERE kind = 'uscita' ORDER BY id LIMIT 1"
    );
    const catEntrata = await db.get(
      "SELECT id FROM categories WHERE kind = 'entrata' ORDER BY id LIMIT 1"
    );
    catUscitaId = Number(catUscita.id);
    catEntrataId = Number(catEntrata.id);

    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      ["Dash Entrata", "entrata", catEntrataId, "2027-02-01", "seed", 10000]
    );
    const mUscita = await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      ["Dash Uscita", "uscita", catUscitaId, "2027-02-02", "seed", 4000]
    );
    movementUscitaId = Number(mUscita.lastInsertRowid);
    const fam = await db.run("INSERT INTO families (name, notes) VALUES ($1, $2)", [
      "Dash Fam Reflect",
      "",
    ]);
    familyId = Number(fam.lastInsertRowid);
    const exp = await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [familyId, 2500, "2027-02-03", "seed spesa", catUscitaId]
    );
    expenseId = Number(exp.lastInsertRowid);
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

  it("updates Dashboard entrate/uscite/saldo and spese famiglie after movement and expense changes", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "operatore", "modifica123");

    const before = await agent.get("/?year=2027").expect(200);
    expect(cardAmount(before.text, "Entrate")).toBe("100.00 €");
    expect(cardAmount(before.text, "Uscite")).toBe("65.00 €");
    expect(cardAmount(before.text, "Saldo complessivo")).toBe("35.00 €");
    expect(cardAmount(before.text, "di cui spese famiglie")).toBe("25.00 €");
    expect(before.text).toContain("Dash Fam Reflect");
    expect(before.text).toMatch(/Dash Fam Reflect[\s\S]*?25\.00 €/);

    let csrf = await csrfFromPage(agent, `/movimenti/${movementUscitaId}/modifica`);
    await agent
      .post(`/movimenti/${movementUscitaId}/modifica`)
      .type("form")
      .send({
        name: "Dash Uscita",
        kind: "uscita",
        event_date: "2027-02-02",
        description: "edited",
        amount: "50.00",
        category_id: String(catUscitaId),
        confirm_password: "modifica123",
        _csrf: csrf,
      })
      .expect(302);

    const afterMovEdit = await agent.get("/?year=2027").expect(200);
    expect(cardAmount(afterMovEdit.text, "Uscite")).toBe("75.00 €");
    expect(cardAmount(afterMovEdit.text, "Saldo complessivo")).toBe("25.00 €");
    expect(cardAmount(afterMovEdit.text, "di cui spese famiglie")).toBe("25.00 €");

    csrf = await csrfFromPage(agent, `/movimenti/${movementUscitaId}/elimina`);
    await agent
      .post(`/movimenti/${movementUscitaId}/elimina`)
      .type("form")
      .send({ confirm_password: "modifica123", _csrf: csrf })
      .expect(302);

    const afterMovDelete = await agent.get("/?year=2027").expect(200);
    expect(cardAmount(afterMovDelete.text, "Uscite")).toBe("25.00 €");
    expect(cardAmount(afterMovDelete.text, "Saldo complessivo")).toBe("75.00 €");
    expect(cardAmount(afterMovDelete.text, "di cui spese famiglie")).toBe("25.00 €");

    csrf = await csrfFromPage(agent, `/spese-famiglie/${expenseId}/modifica`);
    await agent
      .post(`/spese-famiglie/${expenseId}/modifica`)
      .type("form")
      .send({
        family_id: String(familyId),
        event_date: "2027-02-03",
        description: "edited spesa",
        amount: "10.00",
        category_id: String(catUscitaId),
        confirm_password: "modifica123",
        _csrf: csrf,
      })
      .expect(302);

    const afterExpEdit = await agent.get("/?year=2027").expect(200);
    expect(cardAmount(afterExpEdit.text, "Uscite")).toBe("10.00 €");
    expect(cardAmount(afterExpEdit.text, "Saldo complessivo")).toBe("90.00 €");
    expect(cardAmount(afterExpEdit.text, "di cui spese famiglie")).toBe("10.00 €");
    expect(afterExpEdit.text).toMatch(/Dash Fam Reflect[\s\S]*?10\.00 €/);

    csrf = await csrfFromPage(agent, `/spese-famiglie/${expenseId}/elimina`);
    await agent
      .post(`/spese-famiglie/${expenseId}/elimina`)
      .type("form")
      .send({ confirm_password: "modifica123", _csrf: csrf })
      .expect(302);

    const afterExpDelete = await agent.get("/?year=2027").expect(200);
    expect(cardAmount(afterExpDelete.text, "Entrate")).toBe("100.00 €");
    expect(cardAmount(afterExpDelete.text, "Uscite")).toBe("0.00 €");
    expect(cardAmount(afterExpDelete.text, "Saldo complessivo")).toBe("100.00 €");
    expect(cardAmount(afterExpDelete.text, "di cui spese famiglie")).toBe("0.00 €");
    expect(afterExpDelete.text).toMatch(/Dash Fam Reflect[\s\S]*?0\.00 €/);
  });
});
