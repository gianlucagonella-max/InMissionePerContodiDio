/**
 * Aggregate entrate/uscite/saldo from movements.
 * Optional familyExpenseCents are treated as uscite (spese famiglie).
 * Formula: uscite = uscite movimenti + spese famiglie; saldo = entrate - uscite.
 */
function computeTotals(movements, familyExpenseCents = 0) {
  let entrate = 0;
  let uscite = 0;
  for (const movement of movements) {
    if (movement.kind === "entrata") entrate += movement.amount_cents;
    if (movement.kind === "uscita") uscite += movement.amount_cents;
  }
  const familyExpenses = Number(familyExpenseCents) || 0;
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
    expenseMap.set(e.family_id, (expenseMap.get(e.family_id) || 0) + e.amount_cents);
  }
  return families.map((family) => ({
    ...family,
    total_expense_cents: expenseMap.get(family.id) || 0,
  }));
}

function computeYearMovement(snapshotStartCents, snapshotEndCents) {
  if (snapshotStartCents == null || snapshotEndCents == null) return null;
  return snapshotEndCents - snapshotStartCents;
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
    .filter((row) => String(row.as_of_date || "").startsWith(yearPrefix))
    .slice()
    .sort((a, b) => String(a.as_of_date).localeCompare(String(b.as_of_date)));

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

module.exports = {
  computeTotals,
  computeFamilyBalances,
  computeYearMovement,
  resolveYearSnapshots,
  parseReportYear,
};
