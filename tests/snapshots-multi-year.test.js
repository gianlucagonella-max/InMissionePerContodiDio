const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { loginAs, csrfFromPage } = require("./helpers/auth");

const dbPath = path.join(os.tmpdir(), `sv-snapshots-test-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped } = require("../src/server");
// eslint-disable-next-line global-require
const { db } = require("../src/db");

describe("multi-year bank snapshots", () => {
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

  it("saves start/end snapshots for years after 2027 and shows year movement", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "operatore", "modifica123");
    const csrf = await csrfFromPage(agent, "/snapshot-banca");

    await agent
      .post("/snapshot-banca")
      .type("form")
      .send({
        start_date: "2028-01-01",
        start_amount: "1500.00",
        end_date: "2028-12-31",
        end_amount: "1750.50",
        note: "Anno 2028",
        _csrf: csrf,
      })
      .expect(302);

    const start = await db.get(
      "SELECT amount_cents, note FROM bank_snapshots WHERE as_of_date = $1",
      ["2028-01-01"]
    );
    const end = await db.get(
      "SELECT amount_cents, note FROM bank_snapshots WHERE as_of_date = $1",
      ["2028-12-31"]
    );
    expect(start.amount_cents).toBe(150000);
    expect(end.amount_cents).toBe(175050);
    expect(start.note).toBe("Anno 2028");

    const dashboard = await agent.get("/?year=2028").expect(200);
    expect(dashboard.text).toContain("Snapshot anno 2028");
    expect(dashboard.text).toContain("2028-01-01");
    expect(dashboard.text).toContain("2028-12-31");
    expect(dashboard.text).toContain("250.50 €");

    const report = await agent.get("/report/esporta?year=2028").expect(200);
    expect(report.text).toContain("Anno di riferimento: <strong>2028</strong>");
    expect(report.text).toContain("2028-01-01");
    expect(report.text).toContain("2028-12-31");
  });

  it("supports custom start/end dates within a future year", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "operatore", "modifica123");
    const csrf = await csrfFromPage(agent, "/snapshot-banca");

    await agent
      .post("/snapshot-banca")
      .type("form")
      .send({
        start_date: "2030-02-10",
        start_amount: "200.00",
        end_date: "2030-11-15",
        end_amount: "280.00",
        note: "Periodo 2030",
        _csrf: csrf,
      })
      .expect(302);

    const dashboard = await agent.get("/?year=2030").expect(200);
    expect(dashboard.text).toContain("2030-02-10");
    expect(dashboard.text).toContain("2030-11-15");
    expect(dashboard.text).toContain("80.00 €");
  });
});
