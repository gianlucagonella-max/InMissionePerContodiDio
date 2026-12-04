function computeTotals(movements) {
  let entrate = 0;
  let uscite = 0;
  for (const movement of movements) {
    if (movement.kind === "entrata") entrate += movement.amount_cents;
    if (movement.kind === "uscita") uscite += movement.amount_cents;
  }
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

module.exports = {
  computeTotals,
  computeFamilyBalances,
  computeYearMovement,
};
