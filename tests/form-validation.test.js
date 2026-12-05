const {
  validateMovementForm,
  validateFamilyForm,
  validateFamilyExpenseForm,
  validateCategoryForm,
  validateSnapshotForm,
} = require("../src/services/form-validation");

describe("form validation messages", () => {
  it("blocks movement when category kind is incoherent", () => {
    const errors = validateMovementForm({
      name: "Offerta",
      kind: "entrata",
      eventDate: "2027-02-10",
      amountCents: 1000,
      categoryId: 8,
      allowedCategoryIds: [1, 2, 3],
    });
    expect(errors).toContain(
      "La categoria selezionata non è coerente con il tipo di movimento."
    );
  });

  it("accepts valid family expense", () => {
    const errors = validateFamilyExpenseForm({
      familyId: 3,
      eventDate: "2027-01-20",
      amountCents: 2300,
      categoryId: 12,
      allowedExpenseCategoryIds: [12, 18],
      allowedFamilyIds: [3, 5],
    });
    expect(errors).toEqual([]);
  });

  it("rejects invalid movement dates and unknown family ids", () => {
    expect(
      validateMovementForm({
        name: "Offerta",
        kind: "entrata",
        eventDate: "10/02/2027",
        amountCents: 1000,
        categoryId: 1,
        allowedCategoryIds: [1],
      })
    ).toContain("Inserisci una data movimento valida (anni 2000–2100).");

    expect(
      validateFamilyExpenseForm({
        familyId: 99,
        eventDate: "2027-01-20",
        amountCents: 1000,
        categoryId: 12,
        allowedExpenseCategoryIds: [12],
        allowedFamilyIds: [3],
      })
    ).toContain("La famiglia selezionata non è valida.");
  });

  it("returns italian guidance for required fields", () => {
    expect(validateCategoryForm({ name: "", kind: "" }).length).toBeGreaterThan(0);
    expect(validateFamilyForm({ name: "" })[0]).toBe("Inserisci il nome della famiglia.");
    expect(
      validateSnapshotForm({
        startDate: "",
        endDate: "",
        startAmountCents: null,
        endAmountCents: null,
      }).length
    ).toBe(4);
  });

  it("accepts multi-year snapshot ranges beyond 2027", () => {
    expect(
      validateSnapshotForm({
        startDate: "2028-01-01",
        endDate: "2028-12-31",
        startAmountCents: 1000,
        endAmountCents: 2500,
      })
    ).toEqual([]);
    expect(
      validateSnapshotForm({
        startDate: "2031-03-01",
        endDate: "2031-09-30",
        startAmountCents: 0,
        endAmountCents: 500,
      })
    ).toEqual([]);
  });

  it("rejects inverted snapshot date ranges", () => {
    const errors = validateSnapshotForm({
      startDate: "2028-12-31",
      endDate: "2028-01-01",
      startAmountCents: 1000,
      endAmountCents: 2000,
    });
    expect(errors).toContain(
      "La data inizio deve essere precedente alla data fine."
    );
  });
});
