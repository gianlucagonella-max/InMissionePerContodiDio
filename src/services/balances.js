function toCents(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toDateKey(value) {
  if (value == null) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  return raw;
}

/**
 * Aggregate entrate/uscite/saldo from movements.
 * Optional familyExpenseCents are treated as uscite (spese famiglie).
 * Formula: uscite = uscite movimenti + spese famiglie; saldo = entrate - uscite.
 */
function computeTotals(movements, familyExpenseCents = 0) {
  let entrate = 0;
  let uscite = 0;
  for (const movement of movements) {
    const amount = toCents(movement.amount_cents);
    if (movement.kind === "entrata") entrate += amount;
    if (movement.kind === "uscita") uscite += amount;
  }
  const familyExpenses = toCents(familyExpenseCents);
  uscite += familyExpenses;
  return {
    entrate,
    uscite,
    saldo: entrate - uscite,
  };
}

function computeFamilyBalances(families, expenses) {
  const expenseMap = new Map();
  for (const e of expenses) {
    const familyId = Number(e.family_id);
    expenseMap.set(familyId, (expenseMap.get(familyId) || 0) + toCents(e.amount_cents));
  }
  return families.map((family) => {
    const familyId = Number(family.id);
    return {
      ...family,
      id: familyId,
      total_expense_cents: expenseMap.get(familyId) || 0,
    };
  });
}

function computeYearMovement(snapshotStartCents, snapshotEndCents) {
  if (snapshotStartCents == null || snapshotEndCents == null) return null;
  return toCents(snapshotEndCents) - toCents(snapshotStartCents);
}

/**
 * Resolve start/end bank snapshots for a calendar year.
 * Prefers exact 01/01 and 31/12; otherwise uses earliest/latest snapshot in that year.
 */
function resolveYearSnapshots(snapshots, year) {
  const preferredStart = `${year}-01-01`;
  const preferredEnd = `${year}-12-31`;
  const yearPrefix = `${year}-`;
  const inYear = (snapshots || [])
    .map((row) => ({
      ...row,
      as_of_date: toDateKey(row.as_of_date),
      amount_cents: row.amount_cents == null ? null : toCents(row.amount_cents),
    }))
    .filter((row) => row.as_of_date.startsWith(yearPrefix))
    .slice()
    .sort((a, b) => a.as_of_date.localeCompare(b.as_of_date));

  const exactStart = inYear.find((row) => row.as_of_date === preferredStart) || null;
  const exactEnd = inYear.find((row) => row.as_of_date === preferredEnd) || null;
  const start = exactStart || inYear[0] || null;
  const end = exactEnd || inYear[inYear.length - 1] || null;

  return {
    startDate: start?.as_of_date || preferredStart,
    endDate: end?.as_of_date || preferredEnd,
    startCents: start?.amount_cents ?? null,
    endCents: end?.amount_cents ?? null,
  };
}

function parseReportYear(rawYear, fallbackYear = 2027) {
  const selectedYear = Number.parseInt(String(rawYear || fallbackYear), 10);
  if (Number.isInteger(selectedYear) && selectedYear >= 2000 && selectedYear <= 2100) {
    return selectedYear;
  }
  return fallbackYear;
}

function yearDateBounds(year) {
  return {
    startDate: `${year}-01-01`,
    endDate: `${year}-12-31`,
  };
}

module.exports = {
  computeTotals,
  computeFamilyBalances,
  computeYearMovement,
  resolveYearSnapshots,
  parseReportYear,
  yearDateBounds,
  toCents,
  toDateKey,
};
