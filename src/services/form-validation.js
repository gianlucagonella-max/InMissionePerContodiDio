function hasText(value) {
  return String(value || "").trim().length > 0;
}

function isValidKind(kind) {
  return kind === "entrata" || kind === "uscita";
}

function validateMovementForm(input) {
  const errors = [];
  const { name, kind, eventDate, amountCents, categoryId, allowedCategoryIds = [] } = input;

  if (!hasText(name)) errors.push("Inserisci il nome della voce.");
  if (!isValidKind(kind)) errors.push("Seleziona se il movimento è entrata o uscita.");
  if (!hasText(eventDate)) errors.push("Seleziona la data del movimento.");
  if (amountCents == null || amountCents < 0) {
    errors.push("Inserisci un importo valido (maggiore o uguale a zero).");
  }
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    errors.push("Seleziona una categoria.");
  } else if (allowedCategoryIds.length > 0 && !allowedCategoryIds.includes(categoryId)) {
    errors.push("La categoria selezionata non è coerente con il tipo di movimento.");
  }

  return errors;
}

function validateFamilyForm(input) {
  if (!hasText(input.name)) return ["Inserisci il nome della famiglia."];
  return [];
}

function validateFamilyExpenseForm(input) {
  const errors = [];
  const {
    familyId,
    eventDate,
    amountCents,
    categoryId,
    allowedExpenseCategoryIds = [],
  } = input;

  if (!Number.isInteger(familyId) || familyId <= 0) {
    errors.push("Seleziona la famiglia.");
  }
  if (!hasText(eventDate)) errors.push("Seleziona la data della spesa.");
  if (amountCents == null || amountCents < 0) {
    errors.push("Inserisci un importo valido (maggiore o uguale a zero).");
  }
  if (categoryId != null && categoryId > 0 && !allowedExpenseCategoryIds.includes(categoryId)) {
    errors.push("La categoria selezionata non è valida per una spesa famiglia.");
  }

  return errors;
}

function validateCategoryForm(input) {
  const errors = [];
  if (!hasText(input.name)) errors.push("Inserisci il nome categoria.");
  if (!isValidKind(input.kind)) errors.push("Seleziona il tipo categoria (entrata o uscita).");
  return errors;
}

function validateSnapshotForm(input) {
  const errors = [];
  const allowedDates = ["2027-01-01", "2027-12-31"];
  if (!allowedDates.includes(input.asOfDate)) {
    errors.push("Seleziona una data snapshot valida.");
  }
  if (input.amountCents == null) errors.push("Inserisci un importo valido.");
  return errors;
}

module.exports = {
  validateMovementForm,
  validateFamilyForm,
  validateFamilyExpenseForm,
  validateCategoryForm,
  validateSnapshotForm,
};
