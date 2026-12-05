const {
  buildMonthlyStackChart,
  buildFamilyExpenseDonut,
  aggregateFamilyExpenseTotals,
  FAMILY_EXPENSES_SERIES,
  isFamilyAidCategory,
} = require("../src/services/charts");

describe("charts aggregation", () => {
  describe("isFamilyAidCategory", () => {
    it("recognizes family-aid movement categories", () => {
      expect(isFamilyAidCategory("Spese per le famiglie")).toBe(true);
      expect(isFamilyAidCategory("spese famiglie")).toBe(true);
      expect(isFamilyAidCategory("Utenze")).toBe(false);
    });
  });

  describe("buildMonthlyStackChart", () => {
    it("buckets movement uscite by category and month", () => {
      const chart = buildMonthlyStackChart(
        [
          {
            kind: "uscita",
            category_name: "Utenze",
            event_date: "2027-01-15",
            amount_cents: 5000,
          },
          {
            kind: "uscita",
            category_name: "Utenze",
            event_date: "2027-01-20",
            amount_cents: 2500,
          },
          {
            kind: "uscita",
            category_name: "Materiale",
            event_date: "2027-03-01",
            amount_cents: 10000,
          },
          {
            kind: "entrata",
            category_name: "Donazioni",
            event_date: "2027-01-10",
            amount_cents: 99999,
          },
        ],
        []
      );

      expect(chart.labels).toHaveLength(12);
      expect(chart.labels[0]).toBe("Gen");
      const utenze = chart.datasets.find((d) => d.label === "Utenze");
      const materiale = chart.datasets.find((d) => d.label === "Materiale");
      expect(utenze.data[0]).toBe(75);
      expect(utenze.data[2]).toBe(0);
      expect(materiale.data[2]).toBe(100);
      expect(chart.hasData).toBe(true);
    });

    it("adds Spese famiglie series without double-counting family-aid movements", () => {
      const chart = buildMonthlyStackChart(
        [
          {
            kind: "uscita",
            category_name: "Spese per le famiglie",
            event_date: "2027-02-01",
            amount_cents: 8000,
          },
          {
            kind: "uscita",
            category_name: "Manutenzione",
            event_date: "2027-02-10",
            amount_cents: 3000,
          },
        ],
        [
          { event_date: "2027-02-05", amount_cents: 12000 },
          { event_date: "2027-04-01", amount_cents: 4000 },
        ]
      );

      expect(chart.datasets.some((d) => d.label === "Spese per le famiglie")).toBe(
        false
      );
      const famiglie = chart.datasets.find((d) => d.label === FAMILY_EXPENSES_SERIES);
      const manutenzione = chart.datasets.find((d) => d.label === "Manutenzione");
      expect(famiglie).toBeTruthy();
      expect(famiglie.data[1]).toBe(120);
      expect(famiglie.data[3]).toBe(40);
      expect(manutenzione.data[1]).toBe(30);
      expect(chart.datasets[0].label).toBe(FAMILY_EXPENSES_SERIES);
    });

    it("returns empty datasets when there is no uscita data", () => {
      const chart = buildMonthlyStackChart(
        [{ kind: "entrata", category_name: "X", event_date: "2027-01-01", amount_cents: 100 }],
        []
      );
      expect(chart.datasets).toEqual([]);
      expect(chart.hasData).toBe(false);
    });
  });

  describe("buildFamilyExpenseDonut", () => {
    it("computes percent shares of total family expenses", () => {
      const donut = buildFamilyExpenseDonut([
        { familyId: 1, familyName: "Bianchi", amountCents: 17500 },
        { familyId: 2, familyName: "Verdi", amountCents: 20000 },
        { familyId: 3, familyName: "Rossi", amountCents: 9500 },
        { familyId: 4, familyName: "Neri", amountCents: 5000 },
        { familyId: 5, familyName: "Zero", amountCents: 0 },
      ]);

      expect(donut.totalCents).toBe(52000);
      expect(donut.hasData).toBe(true);
      expect(donut.labels).toEqual(["Verdi", "Bianchi", "Rossi", "Neri"]);
      expect(donut.values).toEqual([200, 175, 95, 50]);
      const verdi = donut.slices.find((s) => s.familyName === "Verdi");
      expect(verdi.percent).toBe(38.5);
      const bianchi = donut.slices.find((s) => s.familyName === "Bianchi");
      expect(bianchi.percent).toBe(33.7);
    });

    it("handles empty expenses", () => {
      const donut = buildFamilyExpenseDonut([]);
      expect(donut.hasData).toBe(false);
      expect(donut.totalCents).toBe(0);
      expect(donut.slices).toEqual([]);
    });
  });

  describe("aggregateFamilyExpenseTotals", () => {
    it("sums expenses per family", () => {
      const totals = aggregateFamilyExpenseTotals(
        [
          { id: 1, name: "Bianchi" },
          { id: 2, name: "Verdi" },
        ],
        [
          { family_id: 1, amount_cents: 10000 },
          { family_id: 1, amount_cents: 7500 },
          { family_id: 2, amount_cents: 20000 },
        ]
      );
      const map = Object.fromEntries(totals.map((t) => [t.familyName, t.amountCents]));
      expect(map.Bianchi).toBe(17500);
      expect(map.Verdi).toBe(20000);
    });
  });
});
