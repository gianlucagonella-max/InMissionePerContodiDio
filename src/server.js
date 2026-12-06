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
const {
  parsePage,
  buildPagination,
  slicePage,
  withPaginationUrls,
  buildQueryUrl,
} = require("./services/pagination");
const {
  hasActiveFilters,
  parseMovementFilters,
  movementFiltersQuery,
  buildMovementFilterSql,
  parseCategoryFilters,
  categoryFiltersQuery,
  buildCategoryFilterSql,
  parseSnapshotFilters,
  snapshotFiltersQuery,
  filterSnapshots,
  parseBalanceFilters,
  balanceFiltersQuery,
  filterBalances,
  parseFamilyExpenseFilters,
  familyExpenseFiltersQuery,
  buildFamilyExpenseFilterSql,
  parseFamilyReportFilters,
  familyReportFiltersQuery,
  amountFilterDisplay,
} = require("./services/filters");
const {
  verifySessionPassword,
  passwordGateError,
  safeReturnTo,
} = require("./services/password-reauth");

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

async function countRows(sql, params = []) {
  const row = await db.get(sql, params);
  return Number(row?.count || 0);
}

function paginationFromQuery(req, totalCount, pageParam = "page") {
  const pagination = buildPagination({
    page: parsePage(req.query[pageParam]),
    totalCount,
  });
  return withPaginationUrls(pagination, req.path, req.query, pageParam);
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
    const balanceFilters = parseBalanceFilters(req.query, "q_");
    const filteredFamilyBalances = filterBalances(familyBalances, balanceFilters);
    const balancesQuery = {
      year: reportYear,
      ...balanceFiltersQuery(balanceFilters, "q_"),
    };
    const balancesPagination = withPaginationUrls(
      buildPagination({
        page: parsePage(req.query.page),
        totalCount: filteredFamilyBalances.length,
      }),
      "/",
      balancesQuery
    );
    const pagedFamilyBalances = slicePage(
      filteredFamilyBalances,
      balancesPagination
    );

    const snapshots = await db.all(
      "SELECT as_of_date, amount_cents FROM bank_snapshots ORDER BY as_of_date"
    );
    const resolved = resolveYearSnapshots(snapshots, reportYear);
    const yearMovement = computeYearMovement(resolved.startCents, resolved.endCents);

    return res.render("dashboard", {
      title: "Gestionale San Vincenzo",
      reportYear,
      totals,
      familyBalances: pagedFamilyBalances,
      balancesPagination,
      balanceFilters,
      balanceFiltersActive: hasActiveFilters(balanceFilters),
      balanceClearUrl: buildQueryUrl("/", { year: reportYear }),
      totalFamilyExpenses,
      yearMovement,
      snapshotStartDate: resolved.startDate,
      snapshotEndDate: resolved.endDate,
      snapshotStart: resolved.startCents ?? 0,
      snapshotEnd: resolved.endCents ?? 0,
      amountFilterDisplay,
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

async function loadCategoriesPage(req) {
  const filters = parseCategoryFilters(req.query);
  const filterSql = buildCategoryFilterSql(filters, 1);
  const totalCount = await countRows(
    `SELECT COUNT(*) AS count FROM categories ${filterSql.whereSql()}`,
    filterSql.params
  );
  const pagination = withPaginationUrls(
    buildPagination({
      page: parsePage(req.query.page),
      totalCount,
    }),
    "/categorie",
    categoryFiltersQuery(filters)
  );
  const limitPh = `$${filterSql.params.length + 1}`;
  const offsetPh = `$${filterSql.params.length + 2}`;
  const categories = await db.all(
    `SELECT * FROM categories ${filterSql.whereSql()}
     ORDER BY kind, name LIMIT ${limitPh} OFFSET ${offsetPh}`,
    [...filterSql.params, pagination.limit, pagination.offset]
  );
  return {
    categories,
    pagination,
    filters,
    filtersActive: hasActiveFilters(filters),
    clearUrl: "/categorie",
  };
}

app.get(
  "/categorie",
  requireAuth,
  asyncRoute(async (req, res) => {
    const pageData = await loadCategoriesPage(req);
    return res.render("categories", {
      title: "Categorie",
      ...pageData,
      errorMessage: req.query.error || null,
      formErrors: [],
      formData: {},
      amountFilterDisplay,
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
      const pageData = await loadCategoriesPage(req);
      return res.status(400).render("categories", {
        title: "Categorie",
        ...pageData,
        errorMessage: null,
        formErrors,
        formData: { name, kind },
        amountFilterDisplay,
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

async function loadMovementsPage(req) {
  const filters = parseMovementFilters(req.query);
  const filterSql = buildMovementFilterSql(filters, 1);
  const totalCount = await countRows(
    `SELECT COUNT(*) AS count
     FROM movements m
     JOIN categories c ON c.id = m.category_id
     ${filterSql.whereSql()}`,
    filterSql.params
  );
  const pagination = withPaginationUrls(
    buildPagination({
      page: parsePage(req.query.page),
      totalCount,
    }),
    "/movimenti",
    movementFiltersQuery(filters)
  );
  const limitPh = `$${filterSql.params.length + 1}`;
  const offsetPh = `$${filterSql.params.length + 2}`;
  const movements = await db.all(
    `SELECT m.*, c.name AS category_name
     FROM movements m
     JOIN categories c ON c.id = m.category_id
     ${filterSql.whereSql()}
     ORDER BY m.event_date DESC, m.id DESC
     LIMIT ${limitPh} OFFSET ${offsetPh}`,
    [...filterSql.params, pagination.limit, pagination.offset]
  );
  return {
    movements,
    pagination,
    filters,
    filtersActive: hasActiveFilters(filters),
    clearUrl: "/movimenti",
  };
}

app.get(
  "/movimenti",
  requireAuth,
  asyncRoute(async (req, res) => {
    const categories = await db.all(
      "SELECT id, name, kind FROM categories ORDER BY kind, name"
    );
    const pageData = await loadMovementsPage(req);
    return res.render("movements", {
      title: "Movimenti",
      categories,
      ...pageData,
      formErrors: [],
      formData: {},
      amountFilterDisplay,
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
      const pageData = await loadMovementsPage(req);
      return res.status(400).render("movements", {
        title: "Movimenti",
        categories,
        ...pageData,
        formErrors,
        formData: { name, kind, event_date, description, amount, category_id },
        amountFilterDisplay,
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

async function loadMovementById(id) {
  return db.get(
    `SELECT m.*, c.name AS category_name
     FROM movements m
     JOIN categories c ON c.id = m.category_id
     WHERE m.id = $1`,
    [id]
  );
}

function movementFormDataFromRow(row) {
  return {
    name: row.name,
    kind: row.kind,
    event_date: row.event_date,
    description: row.description || "",
    amount: centsToEuros(toCents(row.amount_cents)),
    category_id: String(row.category_id),
  };
}

app.get(
  "/movimenti/:id/modifica",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const movementId = Number(req.params.id);
    const movement = await loadMovementById(movementId);
    if (!movement) {
      return res.status(404).send("Movimento non trovato.");
    }
    const categories = await db.all(
      "SELECT id, name, kind FROM categories ORDER BY kind, name"
    );
    const returnTo = safeReturnTo(req.query.return_to, "/movimenti");
    return res.render("movement-edit", {
      title: "Modifica movimento",
      movement,
      categories,
      formErrors: [],
      formData: movementFormDataFromRow(movement),
      returnTo,
    });
  })
);

app.post(
  "/movimenti/:id/modifica",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const movementId = Number(req.params.id);
    const movement = await loadMovementById(movementId);
    if (!movement) {
      return res.status(404).send("Movimento non trovato.");
    }
    const returnTo = safeReturnTo(req.body.return_to, "/movimenti");
    const { name, kind, event_date, description, amount, category_id, confirm_password } =
      req.body;
    const amountCents = eurosToCents(amount);
    const numericCategoryId = Number(category_id);
    const categories = await db.all(
      "SELECT id, name, kind FROM categories ORDER BY kind, name"
    );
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
    const passwordOk = await verifySessionPassword(
      req.session.user.id,
      confirm_password
    );
    if (!passwordOk) {
      formErrors.push(passwordGateError(confirm_password));
    }
    if (formErrors.length > 0) {
      return res.status(400).render("movement-edit", {
        title: "Modifica movimento",
        movement,
        categories,
        formErrors,
        formData: { name, kind, event_date, description, amount, category_id },
        returnTo,
      });
    }
    await db.run(
      `UPDATE movements
       SET name = $1, kind = $2, category_id = $3, event_date = $4,
           description = $5, amount_cents = $6
       WHERE id = $7`,
      [
        name.trim(),
        kind,
        numericCategoryId,
        event_date,
        description || "",
        amountCents,
        movementId,
      ]
    );
    return res.redirect(returnTo);
  })
);

app.get(
  "/movimenti/:id/elimina",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const movementId = Number(req.params.id);
    const movement = await loadMovementById(movementId);
    if (!movement) {
      return res.status(404).send("Movimento non trovato.");
    }
    const returnTo = safeReturnTo(req.query.return_to, "/movimenti");
    return res.render("movement-delete", {
      title: "Elimina movimento",
      movement,
      formErrors: [],
      returnTo,
    });
  })
);

app.post(
  "/movimenti/:id/elimina",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const movementId = Number(req.params.id);
    const movement = await loadMovementById(movementId);
    if (!movement) {
      return res.status(404).send("Movimento non trovato.");
    }
    const returnTo = safeReturnTo(req.body.return_to, "/movimenti");
    const passwordOk = await verifySessionPassword(
      req.session.user.id,
      req.body.confirm_password
    );
    if (!passwordOk) {
      return res.status(400).render("movement-delete", {
        title: "Elimina movimento",
        movement,
        formErrors: [passwordGateError(req.body.confirm_password)],
        returnTo,
      });
    }
    await db.run("DELETE FROM movements WHERE id = $1", [movementId]);
    return res.redirect(returnTo);
  })
);

async function loadFamiliesPage(req) {
  const families = await db.all("SELECT * FROM families ORDER BY name");
  const expenseTotals = await db.all(
    "SELECT family_id, amount_cents FROM family_expenses"
  );
  const allBalances = computeFamilyBalances(
    families.map((f) => ({ id: f.id, name: f.name })),
    expenseTotals
  );

  const balanceFilters = parseBalanceFilters(req.query, "bq_");
  const filteredBalances = filterBalances(allBalances, balanceFilters);
  const expenseFilters = parseFamilyExpenseFilters(req.query, "eq_");
  const expenseFilterSql = buildFamilyExpenseFilterSql(expenseFilters, 1);

  const balancesQuery = {
    ...balanceFiltersQuery(balanceFilters, "bq_"),
    ...familyExpenseFiltersQuery(expenseFilters, "eq_"),
  };
  if (req.query.page) balancesQuery.page = req.query.page;
  const balancesPagination = withPaginationUrls(
    buildPagination({
      page: parsePage(req.query.balances_page),
      totalCount: filteredBalances.length,
    }),
    "/famiglie",
    balancesQuery,
    "balances_page"
  );
  const balances = slicePage(filteredBalances, balancesPagination);

  const expensesTotal = await countRows(
    `SELECT COUNT(*) AS count
     FROM family_expenses fe
     JOIN families f ON f.id = fe.family_id
     LEFT JOIN categories c ON c.id = fe.category_id
     ${expenseFilterSql.whereSql()}`,
    expenseFilterSql.params
  );
  const expensesQuery = {
    ...balanceFiltersQuery(balanceFilters, "bq_"),
    ...familyExpenseFiltersQuery(expenseFilters, "eq_"),
  };
  if (req.query.balances_page) {
    expensesQuery.balances_page = req.query.balances_page;
  }
  const expensesPagination = withPaginationUrls(
    buildPagination({
      page: parsePage(req.query.page),
      totalCount: expensesTotal,
    }),
    "/famiglie",
    expensesQuery,
    "page"
  );
  const limitPh = `$${expenseFilterSql.params.length + 1}`;
  const offsetPh = `$${expenseFilterSql.params.length + 2}`;
  const expenses = await db.all(
    `SELECT fe.*, f.name AS family_name, c.name AS category_name
     FROM family_expenses fe
     JOIN families f ON f.id = fe.family_id
     LEFT JOIN categories c ON c.id = fe.category_id
     ${expenseFilterSql.whereSql()}
     ORDER BY fe.event_date DESC, fe.id DESC
     LIMIT ${limitPh} OFFSET ${offsetPh}`,
    [...expenseFilterSql.params, expensesPagination.limit, expensesPagination.offset]
  );
  const categories = await db.all(
    "SELECT id, name FROM categories WHERE kind = 'uscita' ORDER BY name"
  );

  const balanceClearQuery = {
    ...familyExpenseFiltersQuery(expenseFilters, "eq_"),
  };
  if (req.query.page) balanceClearQuery.page = req.query.page;
  const expenseClearQuery = {
    ...balanceFiltersQuery(balanceFilters, "bq_"),
  };
  if (req.query.balances_page) {
    expenseClearQuery.balances_page = req.query.balances_page;
  }

  return {
    families,
    expenses,
    categories,
    balances,
    balancesPagination,
    expensesPagination,
    balanceFilters,
    balanceFiltersActive: hasActiveFilters(balanceFilters),
    balanceClearUrl: buildQueryUrl("/famiglie", balanceClearQuery),
    expenseFilters,
    expenseFiltersActive: hasActiveFilters(expenseFilters),
    expenseClearUrl: buildQueryUrl("/famiglie", expenseClearQuery),
  };
}

app.get(
  "/famiglie",
  requireAuth,
  asyncRoute(async (req, res) => {
    const pageData = await loadFamiliesPage(req);
    return res.render("families", {
      title: "Famiglie",
      ...pageData,
      familyFormErrors: [],
      familyFormData: {},
      expenseFormErrors: [],
      expenseFormData: {},
      amountFilterDisplay,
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
      const pageData = await loadFamiliesPage(req);
      return res.status(400).render("families", {
        title: "Famiglie",
        ...pageData,
        familyFormErrors,
        familyFormData: { name, notes },
        expenseFormErrors: [],
        expenseFormData: {},
        amountFilterDisplay,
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
    const pageData = await loadFamiliesPage(req);
    const allowedExpenseCategoryIds = pageData.categories.map((category) =>
      Number(category.id)
    );
    const allowedFamilyIds = pageData.families.map((family) => Number(family.id));
    const expenseFormErrors = validateFamilyExpenseForm({
      familyId: numericFamilyId,
      eventDate: event_date,
      amountCents,
      categoryId: numericCategoryId,
      allowedExpenseCategoryIds,
      allowedFamilyIds,
    });
    if (expenseFormErrors.length > 0) {
      return res.status(400).render("families", {
        title: "Famiglie",
        ...pageData,
        familyFormErrors: [],
        familyFormData: {},
        expenseFormErrors,
        expenseFormData: { family_id, amount, event_date, description, category_id },
        amountFilterDisplay,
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

async function loadFamilyExpenseById(id) {
  return db.get(
    `SELECT fe.*, f.name AS family_name, c.name AS category_name
     FROM family_expenses fe
     JOIN families f ON f.id = fe.family_id
     LEFT JOIN categories c ON c.id = fe.category_id
     WHERE fe.id = $1`,
    [id]
  );
}

function familyExpenseFormDataFromRow(row) {
  return {
    family_id: String(row.family_id),
    event_date: row.event_date,
    description: row.description || "",
    amount: centsToEuros(toCents(row.amount_cents)),
    category_id: row.category_id == null ? "" : String(row.category_id),
  };
}

async function loadFamilyExpenseEditContext() {
  const families = await db.all("SELECT id, name FROM families ORDER BY name");
  const categories = await db.all(
    "SELECT id, name FROM categories WHERE kind = 'uscita' ORDER BY name"
  );
  return { families, categories };
}

app.get(
  "/spese-famiglie/:id/modifica",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const expenseId = Number(req.params.id);
    const expense = await loadFamilyExpenseById(expenseId);
    if (!expense) {
      return res.status(404).send("Spesa famiglia non trovata.");
    }
    const { families, categories } = await loadFamilyExpenseEditContext();
    const returnTo = safeReturnTo(req.query.return_to, "/famiglie");
    return res.render("family-expense-edit", {
      title: "Modifica spesa famiglia",
      expense,
      families,
      categories,
      formErrors: [],
      formData: familyExpenseFormDataFromRow(expense),
      returnTo,
    });
  })
);

app.post(
  "/spese-famiglie/:id/modifica",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const expenseId = Number(req.params.id);
    const expense = await loadFamilyExpenseById(expenseId);
    if (!expense) {
      return res.status(404).send("Spesa famiglia non trovata.");
    }
    const returnTo = safeReturnTo(req.body.return_to, "/famiglie");
    const { family_id, amount, event_date, description, category_id, confirm_password } =
      req.body;
    const amountCents = eurosToCents(amount);
    const numericFamilyId = Number(family_id);
    const numericCategoryId = category_id ? Number(category_id) : null;
    const { families, categories } = await loadFamilyExpenseEditContext();
    const allowedExpenseCategoryIds = categories.map((category) => Number(category.id));
    const allowedFamilyIds = families.map((family) => Number(family.id));
    const formErrors = validateFamilyExpenseForm({
      familyId: numericFamilyId,
      eventDate: event_date,
      amountCents,
      categoryId: numericCategoryId,
      allowedExpenseCategoryIds,
      allowedFamilyIds,
    });
    const passwordOk = await verifySessionPassword(
      req.session.user.id,
      confirm_password
    );
    if (!passwordOk) {
      formErrors.push(passwordGateError(confirm_password));
    }
    if (formErrors.length > 0) {
      return res.status(400).render("family-expense-edit", {
        title: "Modifica spesa famiglia",
        expense,
        families,
        categories,
        formErrors,
        formData: { family_id, amount, event_date, description, category_id },
        returnTo,
      });
    }
    await db.run(
      `UPDATE family_expenses
       SET family_id = $1, amount_cents = $2, event_date = $3,
           description = $4, category_id = $5
       WHERE id = $6`,
      [
        numericFamilyId,
        amountCents,
        event_date,
        String(description || ""),
        numericCategoryId,
        expenseId,
      ]
    );
    return res.redirect(returnTo);
  })
);

app.get(
  "/spese-famiglie/:id/elimina",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const expenseId = Number(req.params.id);
    const expense = await loadFamilyExpenseById(expenseId);
    if (!expense) {
      return res.status(404).send("Spesa famiglia non trovata.");
    }
    const returnTo = safeReturnTo(req.query.return_to, "/famiglie");
    return res.render("family-expense-delete", {
      title: "Elimina spesa famiglia",
      expense,
      formErrors: [],
      returnTo,
    });
  })
);

app.post(
  "/spese-famiglie/:id/elimina",
  requireWriteRole,
  asyncRoute(async (req, res) => {
    const expenseId = Number(req.params.id);
    const expense = await loadFamilyExpenseById(expenseId);
    if (!expense) {
      return res.status(404).send("Spesa famiglia non trovata.");
    }
    const returnTo = safeReturnTo(req.body.return_to, "/famiglie");
    const passwordOk = await verifySessionPassword(
      req.session.user.id,
      req.body.confirm_password
    );
    if (!passwordOk) {
      return res.status(400).render("family-expense-delete", {
        title: "Elimina spesa famiglia",
        expense,
        formErrors: [passwordGateError(req.body.confirm_password)],
        returnTo,
      });
    }
    await db.run("DELETE FROM family_expenses WHERE id = $1", [expenseId]);
    return res.redirect(returnTo);
  })
);

async function loadFamilyReportData(familyId, reportYear, options = {}) {
  const { paginationReq = null, filterQuery = null } = options;
  const family = await db.get("SELECT id, name, notes FROM families WHERE id = $1", [
    familyId,
  ]);
  if (!family) return null;

  const querySource = filterQuery || paginationReq?.query || {};
  const filters = parseFamilyReportFilters(querySource);
  const filtersActive = hasActiveFilters(filters);

  const { startDate, endDate } = yearDateBounds(reportYear);
  const totalsRow = await db.get(
    `SELECT COUNT(*) AS count, COALESCE(SUM(amount_cents), 0) AS total_cents
     FROM family_expenses
     WHERE family_id = $1 AND event_date >= $2 AND event_date <= $3`,
    [familyId, startDate, endDate]
  );
  // Saldo famiglia = totale anno (non filtrato / non paginato).
  const totalExpenseCents = toCents(totalsRow?.total_cents || 0);

  const filterSql = buildFamilyExpenseFilterSql(filters, 4, {
    includeFamilyName: false,
  });
  const filteredCountRow = await db.get(
    `SELECT COUNT(*) AS count
     FROM family_expenses fe
     LEFT JOIN categories c ON c.id = fe.category_id
     WHERE fe.family_id = $1 AND fe.event_date >= $2 AND fe.event_date <= $3
     ${filterSql.andSql()}`,
    [familyId, startDate, endDate, ...filterSql.params]
  );
  const filteredCount = Number(filteredCountRow?.count || 0);

  let pagination = null;
  let expenses;
  const filterQueryParams = familyReportFiltersQuery(filters);
  if (paginationReq) {
    pagination = withPaginationUrls(
      buildPagination({
        page: parsePage(paginationReq.query.page),
        totalCount: filteredCount,
      }),
      `/famiglie/${familyId}/report`,
      { year: reportYear, ...filterQueryParams }
    );
    const limitPh = `$${4 + filterSql.params.length}`;
    const offsetPh = `$${5 + filterSql.params.length}`;
    expenses = await db.all(
      `SELECT fe.id, fe.event_date, fe.description, fe.amount_cents, c.name AS category_name
       FROM family_expenses fe
       LEFT JOIN categories c ON c.id = fe.category_id
       WHERE fe.family_id = $1 AND fe.event_date >= $2 AND fe.event_date <= $3
       ${filterSql.andSql()}
       ORDER BY fe.event_date ASC, fe.id ASC
       LIMIT ${limitPh} OFFSET ${offsetPh}`,
      [
        familyId,
        startDate,
        endDate,
        ...filterSql.params,
        pagination.limit,
        pagination.offset,
      ]
    );
  } else {
    expenses = await db.all(
      `SELECT fe.id, fe.event_date, fe.description, fe.amount_cents, c.name AS category_name
       FROM family_expenses fe
       LEFT JOIN categories c ON c.id = fe.category_id
       WHERE fe.family_id = $1 AND fe.event_date >= $2 AND fe.event_date <= $3
       ${filterSql.andSql()}
       ORDER BY fe.event_date ASC, fe.id ASC`,
      [familyId, startDate, endDate, ...filterSql.params]
    );
  }

  const exportUrl = buildQueryUrl(`/famiglie/${familyId}/report/esporta`, {
    year: reportYear,
    ...filterQueryParams,
  });
  const clearUrl = buildQueryUrl(`/famiglie/${familyId}/report`, {
    year: reportYear,
  });

  return {
    family: {
      id: Number(family.id),
      name: family.name,
      notes: family.notes || "",
    },
    reportYear,
    expenses,
    pagination,
    filters,
    filtersActive,
    clearUrl,
    exportUrl,
    filteredCount,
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
    const data = await loadFamilyReportData(familyId, reportYear, {
      paginationReq: req,
    });
    if (!data) {
      return res.status(404).send("Famiglia non trovata.");
    }
    const families = await db.all("SELECT id, name FROM families ORDER BY name");
    const { donutChart } = await loadYearChartData(reportYear);
    return res.render("family-report", {
      title: `Scheda famiglia — ${data.family.name}`,
      families: families.map((row) => ({ id: Number(row.id), name: row.name })),
      donutChart,
      amountFilterDisplay,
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
    const data = await loadFamilyReportData(familyId, reportYear, {
      filterQuery: req.query,
    });
    if (!data) {
      return res.status(404).send("Famiglia non trovata.");
    }
    const { donutChart } = await loadYearChartData(reportYear);
    return res.render("family-export-report", {
      title: `Report famiglia — ${data.family.name} (${reportYear})`,
      donutChart,
      amountFilterDisplay,
      ...data,
    });
  })
);

async function loadSnapshotsPage(req) {
  const reportYear = parseReportYear(req.query.year);
  const allSnapshots = await db.all(
    "SELECT * FROM bank_snapshots ORDER BY as_of_date"
  );
  const resolved = resolveYearSnapshots(allSnapshots, reportYear);
  const startRow = allSnapshots.find((row) => row.as_of_date === resolved.startDate);
  const endRow = allSnapshots.find((row) => row.as_of_date === resolved.endDate);
  const filters = parseSnapshotFilters(req.query);
  const filteredSnapshots = filterSnapshots(allSnapshots, filters);
  const listQuery = {
    year: req.query.year,
    ...snapshotFiltersQuery(filters),
  };
  const pagination = withPaginationUrls(
    buildPagination({
      page: parsePage(req.query.page),
      totalCount: filteredSnapshots.length,
    }),
    "/snapshot-banca",
    listQuery
  );
  const snapshots = slicePage(filteredSnapshots, pagination);
  return {
    reportYear,
    snapshots,
    pagination,
    filters,
    filtersActive: hasActiveFilters(filters),
    clearUrl: buildQueryUrl("/snapshot-banca", {
      year: req.query.year || undefined,
    }),
    resolved,
    startRow,
    endRow,
    allSnapshots,
  };
}

app.get(
  "/snapshot-banca",
  requireAuth,
  asyncRoute(async (req, res) => {
    const pageData = await loadSnapshotsPage(req);
    const { snapshots, pagination, resolved, startRow, endRow } = pageData;
    return res.render("snapshots", {
      title: "Snapshot Banca/Cassa",
      ...pageData,
      formErrors: [],
      formData: {
        start_date: resolved.startDate,
        end_date: resolved.endDate,
        start_amount:
          startRow != null ? centsToEuros(startRow.amount_cents) : "",
        end_amount: endRow != null ? centsToEuros(endRow.amount_cents) : "",
        note: startRow?.note || endRow?.note || "",
      },
      amountFilterDisplay,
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
      const pageData = await loadSnapshotsPage(req);
      return res.status(400).render("snapshots", {
        title: "Snapshot Banca/Cassa",
        ...pageData,
        formErrors,
        formData,
        amountFilterDisplay,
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
