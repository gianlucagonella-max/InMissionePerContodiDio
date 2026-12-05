const path = require("path");
const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const { db } = require("./db");
const { runMigrations, seedDefaults } = require("./migrations");
const { requireAuth, requireWriteRole } = require("./middleware/auth");
const { securityHeaders } = require("./middleware/security-headers");
const { ensureCsrfToken, verifyCsrf } = require("./middleware/csrf");
const { createLoginRateLimiter } = require("./middleware/login-rate-limit");
const { eurosToCents, centsToEuros } = require("./services/money");
const {
  computeTotals,
  computeFamilyBalances,
  computeYearMovement,
  resolveYearSnapshots,
  parseReportYear,
  yearDateBounds,
  toCents,
} = require("./services/balances");
const {
  buildMonthlyStackChart,
  buildFamilyExpenseDonut,
  aggregateFamilyExpenseTotals,
} = require("./services/charts");
const {
  getCategoryUsage,
  canDeleteCategory,
} = require("./services/category-guards");
const {
  validateMovementForm,
  validateFamilyForm,
  validateFamilyExpenseForm,
  validateCategoryForm,
  validateSnapshotForm,
} = require("./services/form-validation");

const isProduction = process.env.NODE_ENV === "production";
if (isProduction && !process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET è obbligatorio in produzione.");
}

const app = express();
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "..", "views"));

const trustProxy = String(process.env.TRUST_PROXY || "").toLowerCase();
if (trustProxy === "1" || trustProxy === "true") {
  app.set("trust proxy", 1);
}

app.use(securityHeaders({ isProduction }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "..", "public")));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "san-vincenzo-dev-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: isProduction,
    },
  })
);

const loginRateLimit = createLoginRateLimiter();

app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.formatEuro = (cents) => `${centsToEuros(cents)} €`;
  res.locals.currentPath = req.path;
  next();
});
app.use(ensureCsrfToken);
app.use(verifyCsrf);

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

async function loadYearChartData(reportYear) {
  const { startDate, endDate } = yearDateBounds(reportYear);
  const movements = await db.all(
    `SELECT m.kind, m.event_date, m.amount_cents, c.name AS category_name
     FROM movements m
     JOIN categories c ON c.id = m.category_id
     WHERE m.event_date >= $1 AND m.event_date <= $2`,
    [startDate, endDate]
  );
  const families = await db.all("SELECT id, name FROM families ORDER BY name");
  const familyExpenses = await db.all(
    `SELECT fe.family_id, fe.event_date, fe.amount_cents, f.name AS family_name
     FROM family_expenses fe
     JOIN families f ON f.id = fe.family_id
     WHERE fe.event_date >= $1 AND fe.event_date <= $2`,
    [startDate, endDate]
  );
  const stackChart = buildMonthlyStackChart(movements, familyExpenses);
  const familyTotals = aggregateFamilyExpenseTotals(families, familyExpenses);
  const donutChart = buildFamilyExpenseDonut(familyTotals);
  return { stackChart, donutChart };
}

app.get(
  "/",
  requireAuth,
  asyncRoute(async (req, res) => {
    const reportYear = parseReportYear(req.query.year);
    const { startDate, endDate } = yearDateBounds(reportYear);
    const movements = await db.all(
      `SELECT id, kind, amount_cents FROM movements
       WHERE event_date >= $1 AND event_date <= $2
       ORDER BY event_date DESC`,
      [startDate, endDate]
    );
    const families = await db.all("SELECT id, name FROM families ORDER BY name");
    const expenses = await db.all(
      `SELECT family_id, amount_cents FROM family_expenses
       WHERE event_date >= $1 AND event_date <= $2`,
      [startDate, endDate]
    );
    const familyBalances = computeFamilyBalances(families, expenses);
    const totalFamilyExpenses = familyBalances.reduce(
      (acc, row) => acc + row.total_expense_cents,
      0
    );
    // Stessa formula del report: uscite = movimenti uscita + spese famiglie.
    const totals = computeTotals(movements, totalFamilyExpenses);

    const snapshots = await db.all(
      "SELECT as_of_date, amount_cents FROM bank_snapshots ORDER BY as_of_date"
    );
    const resolved = resolveYearSnapshots(snapshots, reportYear);
    const yearMovement = computeYearMovement(resolved.startCents, resolved.endCents);

    return res.render("dashboard", {
      title: "Gestionale San Vincenzo",
      reportYear,
      totals,
      familyBalances,
      totalFamilyExpenses,
      yearMovement,
      snapshotStartDate: resolved.startDate,
      snapshotEndDate: resolved.endDate,
      snapshotStart: resolved.startCents ?? 0,
      snapshotEnd: resolved.endCents ?? 0,
    });
  })
);

app.get(
  "/report/esporta",
  requireAuth,
  asyncRoute(async (req, res) => {
    const reportYear = parseReportYear(req.query.year);
    const { startDate, endDate } = yearDateBounds(reportYear);

    const movements = await db.all(
      `SELECT m.name, m.kind, m.event_date, m.description, m.amount_cents, c.name AS category_name
       FROM movements m
       JOIN categories c ON c.id = m.category_id
       WHERE m.event_date >= $1 AND m.event_date <= $2
       ORDER BY m.event_date ASC, m.id ASC`,
      [startDate, endDate]
    );

    const familyExpenses = await db.all(
      `SELECT f.name AS family_name, fe.event_date, fe.description, fe.amount_cents
       FROM family_expenses fe
       JOIN families f ON f.id = fe.family_id
       WHERE fe.event_date >= $1 AND fe.event_date <= $2
       ORDER BY f.name ASC, fe.event_date ASC, fe.id ASC`,
      [startDate, endDate]
    );
    const familyExpenseMap = new Map();
    familyExpenses.forEach((expense) => {
      if (!familyExpenseMap.has(expense.family_name)) {
        familyExpenseMap.set(expense.family_name, {
          familyName: expense.family_name,
          totalExpenseCents: 0,
          rows: [],
        });
      }
      const familyRow = familyExpenseMap.get(expense.family_name);
      familyRow.totalExpenseCents += toCents(expense.amount_cents);
      familyRow.rows.push({
        eventDate: expense.event_date,
        description: expense.description || "",
        amountCents: toCents(expense.amount_cents),
      });
    });
    const familyExpenseDetails = [...familyExpenseMap.values()];
    const totalFamilyExpenses = familyExpenseDetails.reduce(
      (sum, familyRow) => sum + familyRow.totalExpenseCents,
      0
    );
    // Totale uscite = uscite movimenti + spese famiglie (vedi computeTotals).
    const totals = computeTotals(movements, totalFamilyExpenses);

    const snapshots = await db.all(
      "SELECT as_of_date, amount_cents FROM bank_snapshots ORDER BY as_of_date"
    );
    const resolved = resolveYearSnapshots(snapshots, reportYear);
    const { stackChart, donutChart } = await loadYearChartData(reportYear);

    return res.render("export-report", {
      title: `Report annuale ${reportYear}`,
      reportYear,
      periodLabel: `${resolved.startDate} → ${resolved.endDate}`,
      totals,
      totalFamilyExpenses,
      familyExpenseDetails,
      snapshotStartDate: resolved.startDate,
      snapshotStart: resolved.startCents ?? 0,
      snapshotEndDate: resolved.endDate,
      snapshotEnd: resolved.endCents ?? 0,
      movements,
      stackChart,
      donutChart,
      generatedAt: new Intl.DateTimeFormat("it-IT", {
        timeZone: "Europe/Rome",
        dateStyle: "short",
        timeStyle: "short",
      }).format(new Date()),
    });
  })
);

app.get(
  "/grafici",
  requireAuth,
  asyncRoute(async (req, res) => {
    const reportYear = parseReportYear(req.query.year);
    const { stackChart, donutChart } = await loadYearChartData(reportYear);
    return res.render("charts", {
      title: "Grafici",
      reportYear,
      stackChart,
      donutChart,
    });
  })
);

app.get("/login", (req, res) => {
  if (req.session.user) return res.redirect("/");
  return res.render("login", { title: "Login", error: null });
});

app.post(
  "/login",
  loginRateLimit.check,
  asyncRoute(async (req, res) => {
    const { username, password } = req.body;
    const user = await db.get(
      "SELECT id, username, role, password_hash FROM users WHERE username = $1",
      [username]
    );
    if (!user || !bcrypt.compareSync(password || "", user.password_hash)) {
      loginRateLimit.recordFailure(req, username);
      // eslint-disable-next-line no-console
      console.warn(
        `[auth] login fallito username=${String(username || "").trim() || "(vuoto)"} ip=${loginRateLimit.clientIp(req)}`
      );
      const locked = loginRateLimit.getState(req, username);
      if (locked?.lockedUntil && locked.lockedUntil > Date.now()) {
        return res.status(429).render("login", {
          title: "Login",
          error: loginRateLimit.LOCKOUT_MESSAGE,
        });
      }
      return res.status(401).render("login", {
        title: "Login",
        error: "Credenziali non valide",
      });
    }
    loginRateLimit.clear(req, username);
    const sessionUser = {
      id: Number(user.id),
      username: user.username,
      role: user.role,
    };
    await new Promise((resolve, reject) => {
      req.session.regenerate((err) => (err ? reject(err) : resolve()));
    });
    req.session.user = sessionUser;
    return res.redirect("/");
  })
);

app.post("/logout", requireAuth, (req, res) => {
  req.session.destroy(() => res.redirect("/login"));
});

app.get(
  "/categorie",
  requireAuth,
  asyncRoute(async (req, res) => {
    const categories = await db.all("SELECT * FROM categories ORDER BY kind, name");
    return res.render("categories", {
      title: "Categorie",
      categories,
      errorMessage: req.query.error || null,
      formErrors: [],
      formData: {},
    });
  })
);

app.post(
  "/categorie",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const { name, kind } = req.body;
    const formErrors = validateCategoryForm({ name, kind });
    if (formErrors.length > 0) {
      const categories = await db.all("SELECT * FROM categories ORDER BY kind, name");
      return res.status(400).render("categories", {
        title: "Categorie",
        categories,
        errorMessage: null,
        formErrors,
        formData: { name, kind },
      });
    }
    await db.run("INSERT INTO categories (name, kind) VALUES ($1, $2)", [
      name.trim(),
      kind,
    ]);
    return res.redirect("/categorie");
  })
);

app.post(
  "/categorie/:id/delete",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const categoryId = Number(req.params.id);
    const usage = await getCategoryUsage(db, categoryId);
    if (!canDeleteCategory(usage)) {
      const message =
        "Categoria non eliminabile: è già usata in movimenti o spese famiglie.";
      return res.redirect(`/categorie?error=${encodeURIComponent(message)}`);
    }
    await db.run("DELETE FROM categories WHERE id = $1", [categoryId]);
    return res.redirect("/categorie");
  })
);

app.get(
  "/movimenti",
  requireAuth,
  asyncRoute(async (req, res) => {
    const categories = await db.all(
      "SELECT id, name, kind FROM categories ORDER BY kind, name"
    );
    const movements = await db.all(
      `SELECT m.*, c.name AS category_name
       FROM movements m
       JOIN categories c ON c.id = m.category_id
       ORDER BY m.event_date DESC, m.id DESC`
    );
    return res.render("movements", {
      title: "Movimenti",
      categories,
      movements,
      formErrors: [],
      formData: {},
    });
  })
);

app.post(
  "/movimenti",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const { name, kind, event_date, description, amount, category_id } = req.body;
    const amountCents = eurosToCents(amount);
    const numericCategoryId = Number(category_id);
    const categories = await db.all("SELECT id, name, kind FROM categories ORDER BY kind, name");
    const allowedCategoryIds = categories
      .filter((category) => category.kind === kind)
      .map((category) => Number(category.id));
    const formErrors = validateMovementForm({
      name,
      kind,
      eventDate: event_date,
      amountCents,
      categoryId: numericCategoryId,
      allowedCategoryIds,
    });
    if (formErrors.length > 0) {
      const movements = await db.all(
        `SELECT m.*, c.name AS category_name
         FROM movements m
         JOIN categories c ON c.id = m.category_id
         ORDER BY m.event_date DESC, m.id DESC`
      );
      return res.status(400).render("movements", {
        title: "Movimenti",
        categories,
        movements,
        formErrors,
        formData: { name, kind, event_date, description, amount, category_id },
      });
    }
    await db.run(
      `INSERT INTO movements (name, kind, category_id, event_date, description, amount_cents)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [name.trim(), kind, numericCategoryId, event_date, description || "", amountCents]
    );
    return res.redirect("/movimenti");
  })
);

app.get(
  "/famiglie",
  requireAuth,
  asyncRoute(async (req, res) => {
    const families = await db.all("SELECT * FROM families ORDER BY name");
    const expenses = await db.all(
      `SELECT fe.*, f.name AS family_name, c.name AS category_name
      FROM family_expenses fe
      JOIN families f ON f.id = fe.family_id
      LEFT JOIN categories c ON c.id = fe.category_id
      ORDER BY fe.event_date DESC, fe.id DESC`
    );
    const categories = await db.all(
      "SELECT id, name FROM categories WHERE kind = 'uscita' ORDER BY name"
    );
    const balances = computeFamilyBalances(
      families.map((f) => ({ id: f.id, name: f.name })),
      expenses.map((e) => ({ family_id: e.family_id, amount_cents: e.amount_cents }))
    );
    return res.render("families", {
      title: "Famiglie",
      families,
      expenses,
      categories,
      balances,
      familyFormErrors: [],
      familyFormData: {},
      expenseFormErrors: [],
      expenseFormData: {},
    });
  })
);

app.post(
  "/famiglie",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const name = String(req.body.name || "").trim();
    const notes = String(req.body.notes || "").trim();
    const familyFormErrors = validateFamilyForm({ name });
    if (familyFormErrors.length > 0) {
      const families = await db.all("SELECT * FROM families ORDER BY name");
      const expenses = await db.all(
        `SELECT fe.*, f.name AS family_name, c.name AS category_name
        FROM family_expenses fe
        JOIN families f ON f.id = fe.family_id
        LEFT JOIN categories c ON c.id = fe.category_id
        ORDER BY fe.event_date DESC, fe.id DESC`
      );
      const categories = await db.all(
        "SELECT id, name FROM categories WHERE kind = 'uscita' ORDER BY name"
      );
      const balances = computeFamilyBalances(
        families.map((f) => ({ id: f.id, name: f.name })),
        expenses.map((e) => ({ family_id: e.family_id, amount_cents: e.amount_cents }))
      );
      return res.status(400).render("families", {
        title: "Famiglie",
        families,
        expenses,
        categories,
        balances,
        familyFormErrors,
        familyFormData: { name, notes },
        expenseFormErrors: [],
        expenseFormData: {},
      });
    }
    await db.run("INSERT INTO families (name, notes) VALUES ($1, $2)", [name, notes]);
    return res.redirect("/famiglie");
  })
);

app.post(
  "/spese-famiglie",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const { family_id, amount, event_date, description, category_id } = req.body;
    const amountCents = eurosToCents(amount);
    const numericFamilyId = Number(family_id);
    const numericCategoryId = category_id ? Number(category_id) : null;
    const families = await db.all("SELECT * FROM families ORDER BY name");
    const expenses = await db.all(
      `SELECT fe.*, f.name AS family_name, c.name AS category_name
      FROM family_expenses fe
      JOIN families f ON f.id = fe.family_id
      LEFT JOIN categories c ON c.id = fe.category_id
      ORDER BY fe.event_date DESC, fe.id DESC`
    );
    const categories = await db.all(
      "SELECT id, name FROM categories WHERE kind = 'uscita' ORDER BY name"
    );
    const allowedExpenseCategoryIds = categories.map((category) => Number(category.id));
    const allowedFamilyIds = families.map((family) => Number(family.id));
    const expenseFormErrors = validateFamilyExpenseForm({
      familyId: numericFamilyId,
      eventDate: event_date,
      amountCents,
      categoryId: numericCategoryId,
      allowedExpenseCategoryIds,
      allowedFamilyIds,
    });
    if (expenseFormErrors.length > 0) {
      const balances = computeFamilyBalances(
        families.map((f) => ({ id: f.id, name: f.name })),
        expenses.map((e) => ({ family_id: e.family_id, amount_cents: e.amount_cents }))
      );
      return res.status(400).render("families", {
        title: "Famiglie",
        families,
        expenses,
        categories,
        balances,
        familyFormErrors: [],
        familyFormData: {},
        expenseFormErrors,
        expenseFormData: { family_id, amount, event_date, description, category_id },
      });
    }
    await db.run(
      `INSERT INTO family_expenses (family_id, amount_cents, event_date, description, category_id)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        numericFamilyId,
        amountCents,
        event_date,
        String(description || ""),
        numericCategoryId,
      ]
    );
    return res.redirect("/famiglie");
  })
);

async function loadFamilyReportData(familyId, reportYear) {
  const family = await db.get("SELECT id, name, notes FROM families WHERE id = $1", [
    familyId,
  ]);
  if (!family) return null;

  const { startDate, endDate } = yearDateBounds(reportYear);
  const expenses = await db.all(
    `SELECT fe.event_date, fe.description, fe.amount_cents, c.name AS category_name
     FROM family_expenses fe
     LEFT JOIN categories c ON c.id = fe.category_id
     WHERE fe.family_id = $1 AND fe.event_date >= $2 AND fe.event_date <= $3
     ORDER BY fe.event_date ASC, fe.id ASC`,
    [familyId, startDate, endDate]
  );
  const totalExpenseCents = expenses.reduce(
    (sum, expense) => sum + toCents(expense.amount_cents),
    0
  );

  return {
    family: {
      id: Number(family.id),
      name: family.name,
      notes: family.notes || "",
    },
    reportYear,
    expenses,
    totalExpenseCents,
    generatedAt: new Intl.DateTimeFormat("it-IT", {
      timeZone: "Europe/Rome",
      dateStyle: "short",
      timeStyle: "short",
    }).format(new Date()),
  };
}

app.get(
  "/famiglie/report",
  requireAuth,
  asyncRoute(async (req, res) => {
    const familyId = Number(req.query.family_id);
    const reportYear = parseReportYear(req.query.year);
    if (!Number.isInteger(familyId) || familyId <= 0) {
      return res.status(400).send("Seleziona una famiglia.");
    }
    const family = await db.get("SELECT id FROM families WHERE id = $1", [familyId]);
    if (!family) {
      return res.status(404).send("Famiglia non trovata.");
    }
    return res.redirect(`/famiglie/${familyId}/report?year=${reportYear}`);
  })
);

app.get(
  "/famiglie/:id/report",
  requireAuth,
  asyncRoute(async (req, res) => {
    const familyId = Number(req.params.id);
    if (!Number.isInteger(familyId) || familyId <= 0) {
      return res.status(404).send("Famiglia non trovata.");
    }
    const reportYear = parseReportYear(req.query.year);
    const data = await loadFamilyReportData(familyId, reportYear);
    if (!data) {
      return res.status(404).send("Famiglia non trovata.");
    }
    const families = await db.all("SELECT id, name FROM families ORDER BY name");
    const { donutChart } = await loadYearChartData(reportYear);
    return res.render("family-report", {
      title: `Scheda famiglia — ${data.family.name}`,
      families: families.map((row) => ({ id: Number(row.id), name: row.name })),
      donutChart,
      ...data,
    });
  })
);

app.get(
  "/famiglie/:id/report/esporta",
  requireAuth,
  asyncRoute(async (req, res) => {
    const familyId = Number(req.params.id);
    if (!Number.isInteger(familyId) || familyId <= 0) {
      return res.status(404).send("Famiglia non trovata.");
    }
    const reportYear = parseReportYear(req.query.year);
    const data = await loadFamilyReportData(familyId, reportYear);
    if (!data) {
      return res.status(404).send("Famiglia non trovata.");
    }
    const { donutChart } = await loadYearChartData(reportYear);
    return res.render("family-export-report", {
      title: `Report famiglia — ${data.family.name} (${reportYear})`,
      donutChart,
      ...data,
    });
  })
);

app.get(
  "/snapshot-banca",
  requireAuth,
  asyncRoute(async (req, res) => {
    const reportYear = parseReportYear(req.query.year);
    const snapshots = await db.all(
      "SELECT * FROM bank_snapshots ORDER BY as_of_date"
    );
    const resolved = resolveYearSnapshots(snapshots, reportYear);
    const startRow = snapshots.find((row) => row.as_of_date === resolved.startDate);
    const endRow = snapshots.find((row) => row.as_of_date === resolved.endDate);
    return res.render("snapshots", {
      title: "Snapshot Banca/Cassa",
      snapshots,
      formErrors: [],
      formData: {
        start_date: resolved.startDate,
        end_date: resolved.endDate,
        start_amount:
          startRow != null ? centsToEuros(startRow.amount_cents) : "",
        end_amount: endRow != null ? centsToEuros(endRow.amount_cents) : "",
        note: startRow?.note || endRow?.note || "",
      },
    });
  })
);

app.post(
  "/snapshot-banca",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const { start_date, end_date, start_amount, end_amount, note } = req.body;
    const startAmountCents = eurosToCents(start_amount);
    const endAmountCents = eurosToCents(end_amount);
    const formErrors = validateSnapshotForm({
      startDate: start_date,
      endDate: end_date,
      startAmountCents,
      endAmountCents,
    });
    const formData = {
      start_date,
      end_date,
      start_amount,
      end_amount,
      note,
    };
    if (formErrors.length > 0) {
      const snapshots = await db.all("SELECT * FROM bank_snapshots ORDER BY as_of_date");
      return res.status(400).render("snapshots", {
        title: "Snapshot Banca/Cassa",
        snapshots,
        formErrors,
        formData,
      });
    }

    const noteText = String(note || "");
    await db.run(
      `INSERT INTO bank_snapshots (as_of_date, amount_cents, note)
       VALUES ($1, $2, $3)
       ON CONFLICT(as_of_date) DO UPDATE SET amount_cents = excluded.amount_cents, note = excluded.note, updated_at = CURRENT_TIMESTAMP`,
      [start_date, startAmountCents, noteText]
    );
    await db.run(
      `INSERT INTO bank_snapshots (as_of_date, amount_cents, note)
       VALUES ($1, $2, $3)
       ON CONFLICT(as_of_date) DO UPDATE SET amount_cents = excluded.amount_cents, note = excluded.note, updated_at = CURRENT_TIMESTAMP`,
      [end_date, endAmountCents, noteText]
    );
    return res.redirect("/snapshot-banca");
  })
);

app.use((error, req, res, next) => {
  if (error && /duplicate|unique/i.test(String(error.message || ""))) {
    return res.status(400).send("Valore già presente.");
  }
  return next(error);
});

app.use((error, req, res, next) => {
  // eslint-disable-next-line no-console
  console.error(error);
  if (res.headersSent) return next(error);
  return res.status(500).send("Errore interno applicativo.");
});

async function bootstrap() {
  await runMigrations();
  await seedDefaults();
}

let bootstrapPromise = null;
function ensureBootstrapped() {
  if (!bootstrapPromise) {
    bootstrapPromise = bootstrap();
  }
  return bootstrapPromise;
}

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  ensureBootstrapped().then(() => {
    app.listen(port, () => {
      // eslint-disable-next-line no-console
      console.log(`Gestionale avviato su http://localhost:${port} (db: ${db.client})`);
    });
  });
}

module.exports = {
  app,
  ensureBootstrapped,
  loginRateLimit,
};
