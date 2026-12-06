const { eurosToCents } = require("./money");
const { buildQueryUrl } = require("./pagination");

function trimFilter(value) {
  const text = String(value ?? "").trim();
  return text === "" ? null : text;
}

function parseTextFilter(query, key) {
  return trimFilter(query?.[key]);
}

function parseKindFilter(query, key) {
  const value = trimFilter(query?.[key]);
  if (value === "entrata" || value === "uscita") return value;
  return null;
}

function parseDateFilter(query, key) {
  const value = trimFilter(query?.[key]);
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return value;
}

function parseAmountCentsFilter(query, key) {
  const value = trimFilter(query?.[key]);
  if (value == null) return null;
  const cents = eurosToCents(value);
  if (cents == null || cents < 0) return null;
  return cents;
}

function createSqlFilterBuilder(startIndex = 1) {
  const clauses = [];
  const params = [];
  let index = startIndex;

  function placeholder() {
    const token = `$${index}`;
    index += 1;
    return token;
  }

  return {
    contains(columnSql, value) {
      if (value == null) return this;
      clauses.push(`LOWER(${columnSql}) LIKE LOWER(${placeholder()})`);
      params.push(`%${value}%`);
      return this;
    },
    equals(columnSql, value) {
      if (value == null) return this;
      clauses.push(`${columnSql} = ${placeholder()}`);
      params.push(value);
      return this;
    },
    gte(columnSql, value) {
      if (value == null) return this;
      clauses.push(`${columnSql} >= ${placeholder()}`);
      params.push(value);
      return this;
    },
    lte(columnSql, value) {
      if (value == null) return this;
      clauses.push(`${columnSql} <= ${placeholder()}`);
      params.push(value);
      return this;
    },
    datePrefix(columnSql, value) {
      // Match DATE or DATETIME columns starting with YYYY-MM-DD.
      if (value == null) return this;
      clauses.push(`${columnSql} >= ${placeholder()}`);
      params.push(value);
      return this;
    },
    datePrefixEnd(columnSql, value) {
      if (value == null) return this;
      clauses.push(`${columnSql} < ${placeholder()}`);
      // Exclusive upper bound: day after + time-safe for datetime columns.
      const nextDay = addOneDay(value);
      params.push(nextDay);
      return this;
    },
    get clauses() {
      return clauses;
    },
    get params() {
      return params;
    },
    whereSql() {
      return clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    },
    andSql() {
      return clauses.length ? `AND ${clauses.join(" AND ")}` : "";
    },
  };
}

function addOneDay(isoDate) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + 1);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function matchesContains(haystack, needle) {
  if (needle == null) return true;
  return String(haystack ?? "")
    .toLowerCase()
    .includes(String(needle).toLowerCase());
}

function matchesEquals(actual, expected) {
  if (expected == null) return true;
  return String(actual ?? "") === String(expected);
}

function matchesRange(value, min, max) {
  const n = Number(value);
  if (min != null && !(n >= min)) return false;
  if (max != null && !(n <= max)) return false;
  return true;
}

function matchesDateRange(value, from, to) {
  const date = String(value ?? "").slice(0, 10);
  if (from != null && date < from) return false;
  if (to != null && date > to) return false;
  return true;
}

function hasActiveFilters(filters) {
  return Object.values(filters || {}).some((value) => value != null && value !== "");
}

function pickQueryParams(query, keys) {
  const out = {};
  keys.forEach((key) => {
    const value = query?.[key];
    if (value === undefined || value === null || value === "") return;
    out[key] = String(value);
  });
  return out;
}

function filtersToQuery(filters, keyMap) {
  const out = {};
  Object.entries(keyMap).forEach(([filterKey, queryKey]) => {
    const value = filters?.[filterKey];
    if (value === undefined || value === null || value === "") return;
    if (typeof value === "number" && filterKey.includes("amount")) {
      // Store euro string for form re-display consistency when coming from cents.
      out[queryKey] = (value / 100).toFixed(2);
      return;
    }
    out[queryKey] = String(value);
  });
  return out;
}

function amountFilterDisplay(cents) {
  if (cents == null) return "";
  return (cents / 100).toFixed(2);
}

function buildClearUrl(basePath, preservedQuery = {}) {
  return buildQueryUrl(basePath, preservedQuery);
}

function parseMovementFilters(query) {
  return {
    name: parseTextFilter(query, "q_name"),
    kind: parseKindFilter(query, "q_kind"),
    dateFrom: parseDateFilter(query, "q_date_from"),
    dateTo: parseDateFilter(query, "q_date_to"),
    description: parseTextFilter(query, "q_description"),
    category: parseTextFilter(query, "q_category"),
    amountMin: parseAmountCentsFilter(query, "q_amount_min"),
    amountMax: parseAmountCentsFilter(query, "q_amount_max"),
    insertedFrom: parseDateFilter(query, "q_inserted_from"),
    insertedTo: parseDateFilter(query, "q_inserted_to"),
  };
}

function movementFiltersQuery(filters) {
  return {
    q_name: filters.name || undefined,
    q_kind: filters.kind || undefined,
    q_date_from: filters.dateFrom || undefined,
    q_date_to: filters.dateTo || undefined,
    q_description: filters.description || undefined,
    q_category: filters.category || undefined,
    q_amount_min: amountFilterDisplay(filters.amountMin) || undefined,
    q_amount_max: amountFilterDisplay(filters.amountMax) || undefined,
    q_inserted_from: filters.insertedFrom || undefined,
    q_inserted_to: filters.insertedTo || undefined,
  };
}

function buildMovementFilterSql(filters, startIndex = 1) {
  return createSqlFilterBuilder(startIndex)
    .contains("m.name", filters.name)
    .equals("m.kind", filters.kind)
    .gte("m.event_date", filters.dateFrom)
    .lte("m.event_date", filters.dateTo)
    .contains("m.description", filters.description)
    .contains("c.name", filters.category)
    .gte("m.amount_cents", filters.amountMin)
    .lte("m.amount_cents", filters.amountMax)
    .datePrefix("m.inserted_at", filters.insertedFrom)
    .datePrefixEnd("m.inserted_at", filters.insertedTo);
}

function parseCategoryFilters(query) {
  return {
    name: parseTextFilter(query, "q_name"),
    kind: parseKindFilter(query, "q_kind"),
  };
}

function categoryFiltersQuery(filters) {
  return {
    q_name: filters.name || undefined,
    q_kind: filters.kind || undefined,
  };
}

function buildCategoryFilterSql(filters, startIndex = 1) {
  return createSqlFilterBuilder(startIndex)
    .contains("name", filters.name)
    .equals("kind", filters.kind);
}

function parseSnapshotFilters(query) {
  return {
    dateFrom: parseDateFilter(query, "q_date_from"),
    dateTo: parseDateFilter(query, "q_date_to"),
    amountMin: parseAmountCentsFilter(query, "q_amount_min"),
    amountMax: parseAmountCentsFilter(query, "q_amount_max"),
    note: parseTextFilter(query, "q_note"),
    insertedFrom: parseDateFilter(query, "q_inserted_from"),
    insertedTo: parseDateFilter(query, "q_inserted_to"),
  };
}

function snapshotFiltersQuery(filters) {
  return {
    q_date_from: filters.dateFrom || undefined,
    q_date_to: filters.dateTo || undefined,
    q_amount_min: amountFilterDisplay(filters.amountMin) || undefined,
    q_amount_max: amountFilterDisplay(filters.amountMax) || undefined,
    q_note: filters.note || undefined,
    q_inserted_from: filters.insertedFrom || undefined,
    q_inserted_to: filters.insertedTo || undefined,
  };
}

function filterSnapshots(rows, filters) {
  return rows.filter((row) => {
    if (!matchesDateRange(row.as_of_date, filters.dateFrom, filters.dateTo)) {
      return false;
    }
    if (!matchesRange(row.amount_cents, filters.amountMin, filters.amountMax)) {
      return false;
    }
    if (!matchesContains(row.note, filters.note)) return false;
    if (
      !matchesDateRange(row.inserted_at, filters.insertedFrom, filters.insertedTo)
    ) {
      return false;
    }
    return true;
  });
}

function parseBalanceFilters(query, prefix = "q_") {
  return {
    name: parseTextFilter(query, `${prefix}name`),
    amountMin: parseAmountCentsFilter(query, `${prefix}amount_min`),
    amountMax: parseAmountCentsFilter(query, `${prefix}amount_max`),
  };
}

function balanceFiltersQuery(filters, prefix = "q_") {
  return {
    [`${prefix}name`]: filters.name || undefined,
    [`${prefix}amount_min`]: amountFilterDisplay(filters.amountMin) || undefined,
    [`${prefix}amount_max`]: amountFilterDisplay(filters.amountMax) || undefined,
  };
}

function filterBalances(rows, filters) {
  return rows.filter((row) => {
    if (!matchesContains(row.name, filters.name)) return false;
    if (
      !matchesRange(row.total_expense_cents, filters.amountMin, filters.amountMax)
    ) {
      return false;
    }
    return true;
  });
}

function parseFamilyExpenseFilters(query, prefix = "eq_") {
  return {
    family: parseTextFilter(query, `${prefix}family`),
    dateFrom: parseDateFilter(query, `${prefix}date_from`),
    dateTo: parseDateFilter(query, `${prefix}date_to`),
    description: parseTextFilter(query, `${prefix}description`),
    category: parseTextFilter(query, `${prefix}category`),
    amountMin: parseAmountCentsFilter(query, `${prefix}amount_min`),
    amountMax: parseAmountCentsFilter(query, `${prefix}amount_max`),
    insertedFrom: parseDateFilter(query, `${prefix}inserted_from`),
    insertedTo: parseDateFilter(query, `${prefix}inserted_to`),
  };
}

function familyExpenseFiltersQuery(filters, prefix = "eq_") {
  return {
    [`${prefix}family`]: filters.family || undefined,
    [`${prefix}date_from`]: filters.dateFrom || undefined,
    [`${prefix}date_to`]: filters.dateTo || undefined,
    [`${prefix}description`]: filters.description || undefined,
    [`${prefix}category`]: filters.category || undefined,
    [`${prefix}amount_min`]: amountFilterDisplay(filters.amountMin) || undefined,
    [`${prefix}amount_max`]: amountFilterDisplay(filters.amountMax) || undefined,
    [`${prefix}inserted_from`]: filters.insertedFrom || undefined,
    [`${prefix}inserted_to`]: filters.insertedTo || undefined,
  };
}

function buildFamilyExpenseFilterSql(filters, startIndex = 1, options = {}) {
  const { includeFamilyName = true } = options;
  const builder = createSqlFilterBuilder(startIndex);
  if (includeFamilyName) {
    builder.contains("f.name", filters.family);
  }
  return builder
    .gte("fe.event_date", filters.dateFrom)
    .lte("fe.event_date", filters.dateTo)
    .contains("fe.description", filters.description)
    .contains("c.name", filters.category)
    .gte("fe.amount_cents", filters.amountMin)
    .lte("fe.amount_cents", filters.amountMax)
    .datePrefix("fe.inserted_at", filters.insertedFrom)
    .datePrefixEnd("fe.inserted_at", filters.insertedTo);
}

function parseFamilyReportFilters(query) {
  return {
    dateFrom: parseDateFilter(query, "q_date_from"),
    dateTo: parseDateFilter(query, "q_date_to"),
    description: parseTextFilter(query, "q_description"),
    category: parseTextFilter(query, "q_category"),
    amountMin: parseAmountCentsFilter(query, "q_amount_min"),
    amountMax: parseAmountCentsFilter(query, "q_amount_max"),
  };
}

function familyReportFiltersQuery(filters) {
  return {
    q_date_from: filters.dateFrom || undefined,
    q_date_to: filters.dateTo || undefined,
    q_description: filters.description || undefined,
    q_category: filters.category || undefined,
    q_amount_min: amountFilterDisplay(filters.amountMin) || undefined,
    q_amount_max: amountFilterDisplay(filters.amountMax) || undefined,
  };
}

module.exports = {
  trimFilter,
  parseTextFilter,
  parseKindFilter,
  parseDateFilter,
  parseAmountCentsFilter,
  createSqlFilterBuilder,
  matchesContains,
  matchesEquals,
  matchesRange,
  matchesDateRange,
  hasActiveFilters,
  pickQueryParams,
  filtersToQuery,
  amountFilterDisplay,
  buildClearUrl,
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
};
