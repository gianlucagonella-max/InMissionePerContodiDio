const fs = require("fs");
const os = require("os");
const path = require("path");
const request = require("supertest");
const { extractCsrfToken, loginAs, csrfFromPage } = require("./helpers/auth");
const { CSRF_ERROR } = require("../src/middleware/csrf");

const dbPath = path.join(os.tmpdir(), `sv-security-mvp-${Date.now()}.sqlite`);
process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = dbPath;

// eslint-disable-next-line global-require
const { app, ensureBootstrapped, loginRateLimit } = require("../src/server");

describe("security MVP", () => {
  beforeAll(async () => {
    await ensureBootstrapped();
  });

  beforeEach(() => {
    loginRateLimit.resetStore();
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

  it("sets baseline security headers on responses", async () => {
    const response = await request(app).get("/login").expect(200);
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["referrer-policy"]).toBe(
      "strict-origin-when-cross-origin"
    );
    expect(String(response.headers["content-security-policy"] || "")).toContain(
      "default-src 'self'"
    );
    expect(response.headers["strict-transport-security"]).toBeUndefined();
  });

  it("rejects POST without CSRF token", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "operatore", "modifica123");

    const response = await agent
      .post("/categorie")
      .type("form")
      .send({ name: "Senza token", kind: "entrata" })
      .expect(403);

    expect(response.text).toContain(CSRF_ERROR);
  });

  it("accepts POST with valid CSRF token", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "operatore", "modifica123");
    const csrf = await csrfFromPage(agent, "/categorie");

    await agent
      .post("/categorie")
      .type("form")
      .send({ name: "Con token", kind: "entrata", _csrf: csrf })
      .expect(302);
  });

  it("keeps consultazione read flows working with CSRF middleware", async () => {
    const agent = request.agent(app);
    await loginAs(agent, "consultazione", "consultazione123");
    await agent.get("/").expect(200);
    await agent.get("/movimenti").expect(200);
    await agent.get("/famiglie").expect(200);
    await agent.get("/grafici?year=2027").expect(200);
    await agent.get("/report/esporta?year=2027").expect(200);
  });

  it("locks login after repeated failures with Italian message", async () => {
    const agent = request.agent(app);
    const loginPage = await agent.get("/login").expect(200);
    let csrf = extractCsrfToken(loginPage.text);

    for (let i = 0; i < 5; i += 1) {
      const response = await agent
        .post("/login")
        .type("form")
        .send({
          username: "operatore",
          password: "password-sbagliata",
          _csrf: csrf,
        });
      expect([401, 429]).toContain(response.status);
      csrf = extractCsrfToken(response.text);
    }

    const locked = await agent
      .post("/login")
      .type("form")
      .send({
        username: "operatore",
        password: "password-sbagliata",
        _csrf: csrf,
      })
      .expect(429);

    expect(locked.text).toContain(loginRateLimit.LOCKOUT_MESSAGE);
  });
});
