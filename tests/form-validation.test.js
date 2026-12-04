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
    });
    expect(errors).toEqual([]);
  });

  it("returns italian guidance for required fields", () => {
    expect(validateCategoryForm({ name: "", kind: "" }).length).toBeGreaterThan(0);
    expect(validateFamilyForm({ name: "" })[0]).toBe("Inserisci il nome della famiglia.");
    expect(validateSnapshotForm({ asOfDate: "2026-01-01", amountCents: null }).length).toBe(2);
  });
});
