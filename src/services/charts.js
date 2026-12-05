const { toCents, toDateKey } = require("./balances");

const MONTH_LABELS_IT = [
  "Gen",
  "Feb",
  "Mar",
  "Apr",
  "Mag",
  "Giu",
  "Lug",
  "Ago",
  "Set",
  "Ott",
  "Nov",
  "Dic",
];

/** Category names that represent family aid booked as movements (avoid double-count). */
const FAMILY_AID_CATEGORY_NAMES = new Set([
  "spese per le famiglie",
  "spese famiglie",
  "spesa famiglie",
]);

const FAMILY_EXPENSES_SERIES = "Spese famiglie";

const CHART_PALETTE = [
  "#1a3a5c",
  "#e07a2f",
  "#2a7a8c",
  "#6b4c9a",
  "#6b7280",
  "#3f7a5c",
  "#b45309",
  "#0e7490",
  "#7c3aed",
  "#be123c",
];

function normalizeCategoryName(name) {
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

function isFamilyAidCategory(categoryName) {
  return FAMILY_AID_CATEGORY_NAMES.has(normalizeCategoryName(categoryName));
}

function monthIndexFromDate(eventDate) {
  const key = toDateKey(eventDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return null;
  const month = Number.parseInt(key.slice(5, 7), 10);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return month - 1;
}

function emptyMonthBuckets() {
  return Array.from({ length: 12 }, () => 0);
}

/**
 * Monthly stacked uscite for a year:
 * - movement outflows by category (excluding family-aid categories to avoid double-count)
 * - family_expenses as distinct series "Spese famiglie"
 */
function buildMonthlyStackChart(movements, familyExpenses) {
  const seriesMap = new Map();

  function ensureSeries(label) {
    if (!seriesMap.has(label)) {
      seriesMap.set(label, emptyMonthBuckets());
    }
    return seriesMap.get(label);
  }

  for (const movement of movements || []) {
    if (movement.kind !== "uscita") continue;
    const categoryName = String(movement.category_name || "Altro").trim() || "Altro";
    if (isFamilyAidCategory(categoryName)) continue;
    const monthIndex = monthIndexFromDate(movement.event_date);
    if (monthIndex == null) continue;
    const buckets = ensureSeries(categoryName);
    buckets[monthIndex] += toCents(movement.amount_cents);
  }

  let hasFamilyExpenses = false;
  for (const expense of familyExpenses || []) {
    const monthIndex = monthIndexFromDate(expense.event_date);
    if (monthIndex == null) continue;
    const amount = toCents(expense.amount_cents);
    if (amount === 0) continue;
    hasFamilyExpenses = true;
    const buckets = ensureSeries(FAMILY_EXPENSES_SERIES);
    buckets[monthIndex] += amount;
  }

  const labels = [...seriesMap.keys()];
  // Keep "Spese famiglie" first when present (matches mock "Famiglie"), then alpha.
  labels.sort((a, b) => {
    if (a === FAMILY_EXPENSES_SERIES) return -1;
    if (b === FAMILY_EXPENSES_SERIES) return 1;
    return a.localeCompare(b, "it");
  });

  const datasets = labels.map((label, index) => ({
    label,
    data: seriesMap.get(label).map((cents) => cents / 100),
    backgroundColor: CHART_PALETTE[index % CHART_PALETTE.length],
  }));

  return {
    labels: MONTH_LABELS_IT.slice(),
    datasets,
    hasData: datasets.some((ds) => ds.data.some((v) => v > 0)) || hasFamilyExpenses,
  };
}

/**
 * Donut: each family's share of total family_expenses for the year.
 */
function buildFamilyExpenseDonut(familyTotals) {
  const rows = (familyTotals || [])
    .map((row) => ({
      familyId: row.familyId != null ? Number(row.familyId) : null,
      familyName: String(row.familyName || row.name || "").trim() || "Senza nome",
      amountCents: toCents(row.amountCents ?? row.total_expense_cents ?? row.totalExpenseCents),
    }))
    .filter((row) => row.amountCents > 0)
    .sort((a, b) => {
      if (b.amountCents !== a.amountCents) return b.amountCents - a.amountCents;
      return a.familyName.localeCompare(b.familyName, "it");
    });

  const totalCents = rows.reduce((sum, row) => sum + row.amountCents, 0);
  const slices = rows.map((row, index) => {
    const percent =
      totalCents > 0 ? Math.round((row.amountCents / totalCents) * 1000) / 10 : 0;
    return {
      familyId: row.familyId,
      familyName: row.familyName,
      amountCents: row.amountCents,
      amountEuros: row.amountCents / 100,
      percent,
      color: CHART_PALETTE[index % CHART_PALETTE.length],
    };
  });

  return {
    labels: slices.map((s) => s.familyName),
    values: slices.map((s) => s.amountEuros),
    colors: slices.map((s) => s.color),
    slices,
    totalCents,
    hasData: slices.length > 0,
  };
}

/**
 * Aggregate family_expenses rows into per-family totals for the donut.
 */
function aggregateFamilyExpenseTotals(families, expenses) {
  const map = new Map();
  for (const family of families || []) {
    const id = Number(family.id);
    map.set(id, {
      familyId: id,
      familyName: family.name,
      amountCents: 0,
    });
  }
  for (const expense of expenses || []) {
    const id = Number(expense.family_id);
    if (!map.has(id)) {
      map.set(id, {
        familyId: id,
        familyName: expense.family_name || `Famiglia ${id}`,
        amountCents: 0,
      });
    }
    const row = map.get(id);
    row.amountCents += toCents(expense.amount_cents);
    if (expense.family_name && (!row.familyName || row.familyName.startsWith("Famiglia "))) {
      row.familyName = expense.family_name;
    }
  }
  return [...map.values()];
}

module.exports = {
  MONTH_LABELS_IT,
  FAMILY_EXPENSES_SERIES,
  FAMILY_AID_CATEGORY_NAMES,
  CHART_PALETTE,
  isFamilyAidCategory,
  buildMonthlyStackChart,
  buildFamilyExpenseDonut,
  aggregateFamilyExpenseTotals,
};
