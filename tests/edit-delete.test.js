const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { loginAs, csrfFromPage } = require("./helpers/auth");

const dbPath = path.join(os.tmpdir(), `sv-edit-delete-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped } = require("../src/server");
// eslint-disable-next-line global-require
const { db } = require("../src/db");

let seedCounter = 0;

function nextSeedTag() {
  seedCounter += 1;
  return `${Date.now()}-${seedCounter}`;
}

async function seedMovement() {
  const category = await db.get(
    "SELECT id FROM categories WHERE kind = 'uscita' ORDER BY id LIMIT 1"
  );
  const tag = nextSeedTag();
  const name = `Voce test ${tag}`;
  const result = await db.run(
    `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [name, "uscita", category.id, "2027-03-15", "nota", 2500]
  );
  const id = Number(result.lastInsertRowid);
  if (!Number.isInteger(id) || id <= 0) {
    const row = await db.get("SELECT id FROM movements WHERE name = $1", [name]);
    return Number(row.id);
  }
  return id;
}

async function seedFamilyExpense() {
  const tag = nextSeedTag();
  const familyName = `Famiglia Test Edit ${tag}`;
  const familyResult = await db.run(
    "INSERT INTO families (name, notes) VALUES ($1, $2)",
    [familyName, ""]
  );
  let familyId = Number(familyResult.lastInsertRowid);
  if (!Number.isInteger(familyId) || familyId <= 0) {
    const family = await db.get("SELECT id FROM families WHERE name = $1", [
      familyName,
    ]);
    familyId = Number(family.id);
  }
  const category = await db.get(
    "SELECT id FROM categories WHERE kind = 'uscita' ORDER BY id LIMIT 1"
  );
  const expenseResult = await db.run(
    `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
     VALUES ($1, $2, $3, $4, $5)`,
    [familyId, 4000, "2027-04-10", `spesa test ${tag}`, category.id]
  );
  let expenseId = Number(expenseResult.lastInsertRowid);
  if (!Number.isInteger(expenseId) || expenseId <= 0) {
    const expense = await db.get(
      "SELECT id FROM family_expenses WHERE family_id = $1 AND description = $2",
      [familyId, `spesa test ${tag}`]
    );
    expenseId = Number(expense.id);
  }
  return {
    familyId,
    expenseId,
    categoryId: Number(category.id),
  };
}

describe("edit and delete with password re-auth", () => {
  beforeAll(async () => {
    await ensureBootstrapped();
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

  it("shows Modifica/Elimina only for modifica on movimenti and famiglie", async () => {
    const movementId = await seedMovement();
    const { expenseId } = await seedFamilyExpense();

    const writer = request.agent(app);
    await loginAs(writer, "operatore", "modifica123");
    const movementsWrite = await writer.get("/movimenti").expect(200);
    expect(movementsWrite.text).toContain(`href="/movimenti/${movementId}/modifica"`);
    expect(movementsWrite.text).toContain(`href="/movimenti/${movementId}/elimina"`);
    expect(movementsWrite.text).toContain(">Modifica</a>");
    expect(movementsWrite.text).toContain(">Elimina</a>");

    const familiesWrite = await writer.get("/famiglie").expect(200);
    expect(familiesWrite.text).toContain(`href="/spese-famiglie/${expenseId}/modifica"`);
    expect(familiesWrite.text).toContain(`href="/spese-famiglie/${expenseId}/elimina"`);

    const reader = request.agent(app);
    await loginAs(reader, "consultazione", "consultazione123");
    const movementsRead = await reader.get("/movimenti").expect(200);
    expect(movementsRead.text).not.toContain("/modifica");
    expect(movementsRead.text).not.toContain("/elimina");
    expect(movementsRead.text).not.toContain(">Modifica</a>");
    expect(movementsRead.text).not.toContain(">Elimina</a>");

    const familiesRead = await reader.get("/famiglie").expect(200);
    expect(familiesRead.text).not.toContain("/spese-famiglie/");
  });

  it("blocks consultazione from edit/delete routes", async () => {
    const movementId = await seedMovement();
    const { expenseId } = await seedFamilyExpense();
    const agent = request.agent(app);
    await loginAs(agent, "consultazione", "consultazione123");

    await agent.get(`/movimenti/${movementId}/modifica`).expect(403);
    await agent.get(`/movimenti/${movementId}/elimina`).expect(403);
    await agent.get(`/spese-famiglie/${expenseId}/modifica`).expect(403);
    await agent.get(`/spese-famiglie/${expenseId}/elimina`).expect(403);

    const csrf = await csrfFromPage(agent, "/categorie");
    await agent
      .post(`/movimenti/${movementId}/modifica`)
      .type("form")
      .send({
        name: "Hack",
        kind: "uscita",
        event_date: "2027-01-01",
        amount: "1",
        category_id: "1",
        confirm_password: "consultazione123",
        _csrf: csrf,
      })
      .expect(403);
  });

  it("rejects movement update/delete without valid password and keeps row", async () => {
    const movementId = await seedMovement();
    const agent = request.agent(app);
    await loginAs(agent, "operatore", "modifica123");
    const csrf = await csrfFromPage(agent, `/movimenti/${movementId}/modifica`);

    const badUpdate = await agent
      .post(`/movimenti/${movementId}/modifica`)
      .type("form")
      .send({
        name: "Nome cambiato",
        kind: "uscita",
        event_date: "2027-03-15",
        description: "nota",
        amount: "30.00",
        category_id: String(
          (
            await db.get(
              "SELECT category_id FROM movements WHERE id = $1",
              [movementId]
            )
          ).category_id
        ),
        confirm_password: "password-sbagliata",
        _csrf: csrf,
      })
      .expect(400);
    expect(badUpdate.text).toContain("Password non valida");

    const unchanged = await db.get("SELECT name, amount_cents FROM movements WHERE id = $1", [
      movementId,
    ]);
    expect(unchanged.name).toMatch(/^Voce test /);
    expect(Number(unchanged.amount_cents)).toBe(2500);

    const csrfDelete = await csrfFromPage(agent, `/movimenti/${movementId}/elimina`);
    const badDelete = await agent
      .post(`/movimenti/${movementId}/elimina`)
      .type("form")
      .send({ confirm_password: "", _csrf: csrfDelete })
      .expect(400);
    expect(badDelete.text).toContain("Inserisci la password di accesso");

    const stillThere = await db.get("SELECT id FROM movements WHERE id = $1", [movementId]);
    expect(stillThere).toBeTruthy();
  });

  it("updates and deletes a movement when password is correct", async () => {
    const movementId = await seedMovement();
    const agent = request.agent(app);
    await loginAs(agent, "operatore", "modifica123");
    const category = await db.get(
      "SELECT category_id FROM movements WHERE id = $1",
      [movementId]
    );
    const csrf = await csrfFromPage(agent, `/movimenti/${movementId}/modifica`);

    await agent
      .post(`/movimenti/${movementId}/modifica`)
      .type("form")
      .send({
        name: "Voce aggiornata",
        kind: "uscita",
        event_date: "2027-03-20",
        description: "aggiornata",
        amount: "45.50",
        category_id: String(category.category_id),
        confirm_password: "modifica123",
        _csrf: csrf,
      })
      .expect(302);

    const updated = await db.get(
      "SELECT name, event_date, description, amount_cents FROM movements WHERE id = $1",
      [movementId]
    );
    expect(updated.name).toBe("Voce aggiornata");
    expect(updated.event_date).toBe("2027-03-20");
    expect(updated.description).toBe("aggiornata");
    expect(Number(updated.amount_cents)).toBe(4550);

    const csrfDelete = await csrfFromPage(agent, `/movimenti/${movementId}/elimina`);
    await agent
      .post(`/movimenti/${movementId}/elimina`)
      .type("form")
      .send({ confirm_password: "modifica123", _csrf: csrfDelete })
      .expect(302);

    const deleted = await db.get("SELECT id FROM movements WHERE id = $1", [movementId]);
    expect(deleted).toBeFalsy();
  });

  it("updates and deletes a family expense and refreshes family balance", async () => {
    const { familyId, expenseId, categoryId } = await seedFamilyExpense();
    const agent = request.agent(app);
    await loginAs(agent, "operatore", "modifica123");

    const before = await db.get(
      "SELECT COALESCE(SUM(amount_cents),0) AS total FROM family_expenses WHERE family_id = $1",
      [familyId]
    );
    expect(Number(before.total)).toBe(4000);

    const csrf = await csrfFromPage(agent, `/spese-famiglie/${expenseId}/modifica`);
    await agent
      .post(`/spese-famiglie/${expenseId}/modifica`)
      .type("form")
      .send({
        family_id: String(familyId),
        event_date: "2027-04-12",
        description: "spesa aggiornata",
        amount: "55.00",
        category_id: String(categoryId),
        confirm_password: "modifica123",
        _csrf: csrf,
      })
      .expect(302);

    const afterUpdate = await db.get(
      "SELECT amount_cents, description FROM family_expenses WHERE id = $1",
      [expenseId]
    );
    expect(Number(afterUpdate.amount_cents)).toBe(5500);
    expect(afterUpdate.description).toBe("spesa aggiornata");

    const balanceAfterUpdate = await db.get(
      "SELECT COALESCE(SUM(amount_cents),0) AS total FROM family_expenses WHERE family_id = $1",
      [familyId]
    );
    expect(Number(balanceAfterUpdate.total)).toBe(5500);

    const report = await agent.get(`/famiglie/${familyId}/report?year=2027`).expect(200);
    expect(report.text).toContain(`href="/spese-famiglie/${expenseId}/modifica`);
    expect(report.text).toContain("55.00 €");

    const csrfDelete = await csrfFromPage(agent, `/spese-famiglie/${expenseId}/elimina`);
    await agent
      .post(`/spese-famiglie/${expenseId}/elimina`)
      .type("form")
      .send({
        confirm_password: "modifica123",
        return_to: `/famiglie/${familyId}/report?year=2027`,
        _csrf: csrfDelete,
      })
      .expect(302);

    const gone = await db.get("SELECT id FROM family_expenses WHERE id = $1", [expenseId]);
    expect(gone).toBeFalsy();
    const balanceAfterDelete = await db.get(
      "SELECT COALESCE(SUM(amount_cents),0) AS total FROM family_expenses WHERE family_id = $1",
      [familyId]
    );
    expect(Number(balanceAfterDelete.total)).toBe(0);
  });

  it("keeps CSRF protection on edit/delete posts", async () => {
    const movementId = await seedMovement();
    const agent = request.agent(app);
    await loginAs(agent, "operatore", "modifica123");

    await agent
      .post(`/movimenti/${movementId}/elimina`)
      .type("form")
      .send({ confirm_password: "modifica123", _csrf: "token-falso" })
      .expect(403);

    const stillThere = await db.get("SELECT id FROM movements WHERE id = $1", [movementId]);
    expect(stillThere).toBeTruthy();
  });
});
