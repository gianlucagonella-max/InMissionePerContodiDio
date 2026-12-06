const {
  parseMovementFilters,
  buildMovementFilterSql,
  parseKindFilter,
  parseAmountCentsFilter,
  parseDateFilter,
  filterBalances,
  filterSnapshots,
  hasActiveFilters,
  movementFiltersQuery,
  familyReportFiltersQuery,
} = require("../src/services/filters");

describe("filter helpers", () => {
  it("parses text, kind, date and amount filters", () => {
    expect(parseKindFilter({ q_kind: "uscita" }, "q_kind")).toBe("uscita");
    expect(parseKindFilter({ q_kind: "altro" }, "q_kind")).toBeNull();
    expect(parseDateFilter({ q_date_from: "2027-03-01" }, "q_date_from")).toBe(
      "2027-03-01"
    );
    expect(parseDateFilter({ q_date_from: "01/03/2027" }, "q_date_from")).toBeNull();
    expect(parseAmountCentsFilter({ q_amount_min: "12,50" }, "q_amount_min")).toBe(
      1250
    );
  });

  it("builds movement SQL filters with portable LIKE and placeholders", () => {
    const filters = parseMovementFilters({
      q_name: "Pane",
      q_kind: "uscita",
      q_date_from: "2027-01-01",
      q_date_to: "2027-12-31",
      q_category: "Cibo",
      q_amount_min: "10",
      q_amount_max: "100",
    });
    const sql = buildMovementFilterSql(filters, 1);
    expect(sql.whereSql()).toContain("WHERE");
    expect(sql.whereSql()).toContain("LOWER(m.name) LIKE LOWER($1)");
    expect(sql.whereSql()).toContain("m.kind = $2");
    expect(sql.params[0]).toBe("%Pane%");
    expect(sql.params[1]).toBe("uscita");
    expect(hasActiveFilters(filters)).toBe(true);
    expect(movementFiltersQuery(filters).q_amount_min).toBe("10.00");
  });

  it("filters balances and snapshots in memory", () => {
    const balances = filterBalances(
      [
        { name: "Rossi", total_expense_cents: 500 },
        { name: "Bianchi", total_expense_cents: 1500 },
      ],
      { name: "ross", amountMin: null, amountMax: 1000 }
    );
    expect(balances).toEqual([{ name: "Rossi", total_expense_cents: 500 }]);

    const snapshots = filterSnapshots(
      [
        {
          as_of_date: "2027-01-01",
          amount_cents: 1000,
          note: "inizio",
          inserted_at: "2027-01-02",
        },
        {
          as_of_date: "2028-01-01",
          amount_cents: 2000,
          note: "altro",
          inserted_at: "2028-01-02",
        },
      ],
      {
        dateFrom: "2027-01-01",
        dateTo: "2027-12-31",
        amountMin: null,
        amountMax: null,
        note: "ini",
        insertedFrom: null,
        insertedTo: null,
      }
    );
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0].note).toBe("inizio");
  });

  it("serializes family report filter query params", () => {
    const query = familyReportFiltersQuery({
      dateFrom: "2027-03-01",
      dateTo: null,
      description: "pane",
      category: null,
      amountMin: 250,
      amountMax: null,
    });
    expect(query).toEqual({
      q_date_from: "2027-03-01",
      q_date_to: undefined,
      q_description: "pane",
      q_category: undefined,
      q_amount_min: "2.50",
      q_amount_max: undefined,
    });
  });
});
