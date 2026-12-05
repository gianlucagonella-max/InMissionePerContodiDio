const {
  computeTotals,
  computeFamilyBalances,
  computeYearMovement,
  resolveYearSnapshots,
  parseReportYear,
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

  it("includes family expenses in uscite and saldo", () => {
    const result = computeTotals(
      [
        { kind: "entrata", amount_cents: 50000 },
        { kind: "uscita", amount_cents: 15000 },
      ],
      17500
    );
    expect(result).toEqual({
      entrate: 50000,
      uscite: 32500,
      saldo: 17500,
    });
  });

  it("coerces string cents like node-pg BIGINT defaults", () => {
    const result = computeTotals(
      [
        { kind: "entrata", amount_cents: "50000" },
        { kind: "uscita", amount_cents: "15000" },
      ],
      "17500"
    );
    expect(result).toEqual({
      entrate: 50000,
      uscite: 32500,
      saldo: 17500,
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

  it("matches family ids when pg returns string ids", () => {
    const result = computeFamilyBalances(
      [{ id: "1", name: "Rossi" }],
      [{ family_id: "1", amount_cents: "2500" }]
    );
    expect(result[0].total_expense_cents).toBe(2500);
  });

  it("resolves snapshots when as_of_date arrives as Date", () => {
    const resolved = resolveYearSnapshots(
      [
        { as_of_date: new Date("2028-01-01T00:00:00.000Z"), amount_cents: "3000" },
        { as_of_date: new Date("2028-12-31T00:00:00.000Z"), amount_cents: "4500" },
      ],
      2028
    );
    expect(resolved).toEqual({
      startDate: "2028-01-01",
      endDate: "2028-12-31",
      startCents: 3000,
      endCents: 4500,
    });
  });

  it("computes movement between snapshots", () => {
    expect(computeYearMovement(10000, 14200)).toBe(4200);
  });

  it("resolves preferred Jan 1 / Dec 31 snapshots for selected year", () => {
    const resolved = resolveYearSnapshots(
      [
        { as_of_date: "2027-01-01", amount_cents: 1000 },
        { as_of_date: "2027-12-31", amount_cents: 2500 },
        { as_of_date: "2028-01-01", amount_cents: 3000 },
        { as_of_date: "2028-12-31", amount_cents: 4500 },
      ],
      2028
    );
    expect(resolved).toEqual({
      startDate: "2028-01-01",
      endDate: "2028-12-31",
      startCents: 3000,
      endCents: 4500,
    });
    expect(computeYearMovement(resolved.startCents, resolved.endCents)).toBe(1500);
  });

  it("falls back to earliest/latest snapshot dates within the year", () => {
    const resolved = resolveYearSnapshots(
      [
        { as_of_date: "2029-03-15", amount_cents: 8000 },
        { as_of_date: "2029-11-20", amount_cents: 9200 },
      ],
      2029
    );
    expect(resolved.startDate).toBe("2029-03-15");
    expect(resolved.endDate).toBe("2029-11-20");
    expect(resolved.startCents).toBe(8000);
    expect(resolved.endCents).toBe(9200);
  });

  it("parses report year within supported range", () => {
    expect(parseReportYear("2030")).toBe(2030);
    expect(parseReportYear("1999")).toBe(2027);
    expect(parseReportYear("not-a-year")).toBe(2027);
  });
});
