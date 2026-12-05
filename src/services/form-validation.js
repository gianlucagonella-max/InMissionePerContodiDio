function hasText(value) {
  return String(value || "").trim().length > 0;
}

function isValidKind(kind) {
  return kind === "entrata" || kind === "uscita";
}

function normalizeIdList(ids = []) {
  return ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0);
}

function validateMovementForm(input) {
  const errors = [];
  const { name, kind, eventDate, amountCents, categoryId, allowedCategoryIds = [] } = input;
  const allowedIds = normalizeIdList(allowedCategoryIds);

  if (!hasText(name)) errors.push("Inserisci il nome della voce.");
  if (!isValidKind(kind)) errors.push("Seleziona se il movimento è entrata o uscita.");
  if (!isValidIsoDate(eventDate)) {
    errors.push("Inserisci una data movimento valida (anni 2000–2100).");
  }
  if (amountCents == null || amountCents < 0) {
    errors.push("Inserisci un importo valido (maggiore o uguale a zero).");
  }
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    errors.push("Seleziona una categoria.");
  } else if (allowedIds.length > 0 && !allowedIds.includes(categoryId)) {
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
    allowedFamilyIds = [],
  } = input;
  const allowedCategoryIds = normalizeIdList(allowedExpenseCategoryIds);
  const familyIds = normalizeIdList(allowedFamilyIds);

  if (!Number.isInteger(familyId) || familyId <= 0) {
    errors.push("Seleziona la famiglia.");
  } else if (familyIds.length > 0 && !familyIds.includes(familyId)) {
    errors.push("La famiglia selezionata non è valida.");
  }
  if (!isValidIsoDate(eventDate)) {
    errors.push("Inserisci una data spesa valida (anni 2000–2100).");
  }
  if (amountCents == null || amountCents < 0) {
    errors.push("Inserisci un importo valido (maggiore o uguale a zero).");
  }
  if (categoryId != null && categoryId > 0 && !allowedCategoryIds.includes(categoryId)) {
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

function isValidIsoDate(value) {
  const raw = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const year = Number.parseInt(raw.slice(0, 4), 10);
  if (year < 2000 || year > 2100) return false;
  const parsed = new Date(`${raw}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === raw;
}

function validateSnapshotForm(input) {
  const errors = [];
  const {
    startDate,
    endDate,
    startAmountCents,
    endAmountCents,
  } = input;

  if (!isValidIsoDate(startDate)) {
    errors.push("Inserisci una data inizio valida (anche per anni successivi al 2027).");
  }
  if (!isValidIsoDate(endDate)) {
    errors.push("Inserisci una data fine valida (anche per anni successivi al 2027).");
  }
  if (isValidIsoDate(startDate) && isValidIsoDate(endDate) && startDate >= endDate) {
    errors.push("La data inizio deve essere precedente alla data fine.");
  }
  if (startAmountCents == null) {
    errors.push("Inserisci un importo valido per la data inizio.");
  }
  if (endAmountCents == null) {
    errors.push("Inserisci un importo valido per la data fine.");
  }
  return errors;
}

module.exports = {
  validateMovementForm,
  validateFamilyForm,
  validateFamilyExpenseForm,
  validateCategoryForm,
  validateSnapshotForm,
  isValidIsoDate,
};
