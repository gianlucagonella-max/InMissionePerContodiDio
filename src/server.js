const path = require("path");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const { db } = require("./db");
const { runMigrations, seedDefaults } = require("./migrations");
const { requireAuth, requireWriteRole } = require("./middleware/auth");
const { eurosToCents, centsToEuros } = require("./services/money");
const {
  computeTotals,
  computeFamilyBalances,
  computeYearMovement,
} = require("./services/balances");

runMigrations();
seedDefaults();

const app = express();
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "..", "views"));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "..", "public")));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "san-vincenzo-dev-secret",
    resave: false,
    saveUninitialized: false,
  })
);

app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.formatEuro = (cents) => `${centsToEuros(cents)} €`;
  next();
});

app.get("/", requireAuth, (req, res) => {
  const movements = db
    .prepare("SELECT id, kind, amount_cents FROM movements ORDER BY event_date DESC")
    .all();
  const totals = computeTotals(movements);
  const families = db.prepare("SELECT id, name FROM families ORDER BY name").all();
  const expenses = db
    .prepare("SELECT family_id, amount_cents FROM family_expenses")
    .all();
  const familyBalances = computeFamilyBalances(families, expenses);
  const totalFamilyExpenses = familyBalances.reduce(
    (acc, row) => acc + row.total_expense_cents,
    0
  );

  const snapshotStart = db
    .prepare("SELECT amount_cents FROM bank_snapshots WHERE as_of_date = ?")
    .get("2027-01-01");
  const snapshotEnd = db
    .prepare("SELECT amount_cents FROM bank_snapshots WHERE as_of_date = ?")
    .get("2027-12-31");
  const yearMovement = computeYearMovement(
    snapshotStart?.amount_cents ?? null,
    snapshotEnd?.amount_cents ?? null
  );

  res.render("dashboard", {
    title: "Gestionale San Vincenzo",
    totals,
    familyBalances,
    totalFamilyExpenses,
    yearMovement,
    snapshotStart: snapshotStart?.amount_cents ?? 0,
    snapshotEnd: snapshotEnd?.amount_cents ?? 0,
  });
});

app.get("/login", (req, res) => {
  if (req.session.user) return res.redirect("/");
  res.render("login", { title: "Login", error: null });
});

app.post("/login", (req, res) => {
  const { username, password } = req.body;
  const user = db
    .prepare("SELECT id, username, role, password_hash FROM users WHERE username = ?")
    .get(username);
  if (!user || !bcrypt.compareSync(password || "", user.password_hash)) {
    return res.status(401).render("login", {
      title: "Login",
      error: "Credenziali non valide",
    });
  }
  req.session.user = { id: user.id, username: user.username, role: user.role };
  return res.redirect("/");
});

app.post("/logout", requireAuth, (req, res) => {
  req.session.destroy(() => res.redirect("/login"));
});

app.get("/categorie", requireAuth, (req, res) => {
  const categories = db
    .prepare("SELECT * FROM categories ORDER BY kind, name")
    .all();
  res.render("categories", { title: "Categorie", categories });
});

app.post("/categorie", requireWriteRole, (req, res) => {
  const { name, kind } = req.body;
  if (!name || !["entrata", "uscita"].includes(kind)) {
    return res.status(400).send("Dati categoria non validi");
  }
  db.prepare("INSERT INTO categories (name, kind) VALUES (?, ?)").run(
    name.trim(),
    kind
  );
  return res.redirect("/categorie");
});

app.post("/categorie/:id/delete", requireWriteRole, (req, res) => {
  db.prepare("DELETE FROM categories WHERE id = ?").run(Number(req.params.id));
  return res.redirect("/categorie");
});

app.get("/movimenti", requireAuth, (req, res) => {
  const categories = db
    .prepare("SELECT id, name, kind FROM categories ORDER BY kind, name")
    .all();
  const movements = db
    .prepare(
      `SELECT m.*, c.name AS category_name
       FROM movements m
       JOIN categories c ON c.id = m.category_id
       ORDER BY m.event_date DESC, m.id DESC`
    )
    .all();
  res.render("movements", { title: "Movimenti", categories, movements });
});

app.post("/movimenti", requireWriteRole, (req, res) => {
  const { name, kind, event_date, description, amount, category_id } = req.body;
  const amountCents = eurosToCents(amount);
  if (
    !name ||
    !["entrata", "uscita"].includes(kind) ||
    !event_date ||
    amountCents == null ||
    amountCents < 0
  ) {
    return res.status(400).send("Dati movimento non validi");
  }
  db.prepare(
    `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(name.trim(), kind, Number(category_id), event_date, description || "", amountCents);
  return res.redirect("/movimenti");
});

app.get("/famiglie", requireAuth, (req, res) => {
  const families = db.prepare("SELECT * FROM families ORDER BY name").all();
  const expenses = db
    .prepare(
      `SELECT fe.*, f.name AS family_name, c.name AS category_name
      FROM family_expenses fe
      JOIN families f ON f.id = fe.family_id
      LEFT JOIN categories c ON c.id = fe.category_id
      ORDER BY fe.event_date DESC, fe.id DESC`
    )
    .all();
  const categories = db
    .prepare("SELECT id, name FROM categories WHERE kind = 'uscita' ORDER BY name")
    .all();
  const balances = computeFamilyBalances(
    families.map((f) => ({ id: f.id, name: f.name })),
    expenses.map((e) => ({ family_id: e.family_id, amount_cents: e.amount_cents }))
  );
  res.render("families", {
    title: "Famiglie",
    families,
    expenses,
    categories,
    balances,
  });
});

app.post("/famiglie", requireWriteRole, (req, res) => {
  const name = String(req.body.name || "").trim();
  const notes = String(req.body.notes || "").trim();
  if (!name) return res.status(400).send("Nome famiglia obbligatorio");
  db.prepare("INSERT INTO families (name, notes) VALUES (?, ?)").run(name, notes);
  return res.redirect("/famiglie");
});

app.post("/spese-famiglie", requireWriteRole, (req, res) => {
  const { family_id, amount, event_date, description, category_id } = req.body;
  const amountCents = eurosToCents(amount);
  if (!family_id || !event_date || amountCents == null || amountCents < 0) {
    return res.status(400).send("Dati spesa famiglia non validi");
  }
  db.prepare(
    `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
     VALUES (?, ?, ?, ?, ?)`
  ).run(
    Number(family_id),
    amountCents,
    event_date,
    String(description || ""),
    category_id ? Number(category_id) : null
  );
  return res.redirect("/famiglie");
});

app.get("/snapshot-banca", requireAuth, (req, res) => {
  const snapshots = db
    .prepare("SELECT * FROM bank_snapshots ORDER BY as_of_date")
    .all();
  res.render("snapshots", { title: "Snapshot Banca/Cassa", snapshots });
});

app.post("/snapshot-banca", requireWriteRole, (req, res) => {
  const { as_of_date, amount, note } = req.body;
  const amountCents = eurosToCents(amount);
  if (!as_of_date || amountCents == null) {
    return res.status(400).send("Dati snapshot non validi");
  }
  db.prepare(
    `INSERT INTO bank_snapshots (as_of_date, amount_cents, note)
     VALUES (?, ?, ?)
     ON CONFLICT(as_of_date) DO UPDATE SET amount_cents = excluded.amount_cents, note = excluded.note, updated_at = CURRENT_TIMESTAMP`
  ).run(as_of_date, amountCents, String(note || ""));
  return res.redirect("/snapshot-banca");
});

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`Gestionale avviato su http://localhost:${port}`);
  });
}

module.exports = {
  app,
};
