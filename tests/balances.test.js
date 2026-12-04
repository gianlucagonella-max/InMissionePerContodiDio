const {
  computeTotals,
  computeFamilyBalances,
  computeYearMovement,
} = require("../src/services/balances");

describe("balance computations", () => {
  it("computes totals from movements", () => {
    const result = computeTotals([
      { kind: "entrata", amount_cents: 10000 },
      { kind: "uscita", amount_cents: 2500 },
      { kind: "entrata", amount_cents: 900 },
    ]);
    expect(result).toEqual({
      entrate: 10900,
      uscite: 2500,
      saldo: 8400,
    });
  });

  it("computes family balances", () => {
    const families = [
      { id: 1, name: "Rossi" },
      { id: 2, name: "Bianchi" },
    ];
    const expenses = [
      { family_id: 1, amount_cents: 1000 },
      { family_id: 1, amount_cents: 500 },
    ];
    const result = computeFamilyBalances(families, expenses);
    expect(result[0].total_expense_cents).toBe(1500);
    expect(result[1].total_expense_cents).toBe(0);
  });

  it("computes movement between snapshots", () => {
    expect(computeYearMovement(10000, 14200)).toBe(4200);
  });
});
