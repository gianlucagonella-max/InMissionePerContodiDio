const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");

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
    await agent
      .post("/login")
      .type("form")
      .send({ username: "consultazione", password: "consultazione123" })
      .expect(302);

    await agent
      .post("/categorie")
      .type("form")
      .send({ name: "Test", kind: "entrata" })
      .expect(403);
  });

  it("allows modifica profile to write", async () => {
    const agent = request.agent(app);
    await agent
      .post("/login")
      .type("form")
      .send({ username: "operatore", password: "modifica123" })
      .expect(302);

    await agent
      .post("/categorie")
      .type("form")
      .send({ name: "Nuova voce", kind: "entrata" })
      .expect(302);
  });
});
