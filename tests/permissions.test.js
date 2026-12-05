const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { loginAs, csrfFromPage } = require("./helpers/auth");

const dbPath = path.join(os.tmpdir(), `sv-test-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped } = require("../src/server");

describe("write permissions", () => {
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

  it("blocks consultazione profile from write actions", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "consultazione", "consultazione123");
    const csrf = await csrfFromPage(agent, "/categorie");

    await agent
      .post("/categorie")
      .type("form")
      .send({ name: "Test", kind: "entrata", _csrf: csrf })
      .expect(403);
  });

  it("allows modifica profile to write", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "operatore", "modifica123");
    const csrf = await csrfFromPage(agent, "/categorie");

    await agent
      .post("/categorie")
      .type("form")
      .send({ name: "Nuova voce", kind: "entrata", _csrf: csrf })
      .expect(302);
  });
});
