function eurosToCents(input) {
  const normalized = String(input ?? "")
    .trim()
    .replace(",", ".");
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100);
}

function centsToEuros(cents) {
  return (cents / 100).toFixed(2);
}

module.exports = {
  eurosToCents,
  centsToEuros,
};
