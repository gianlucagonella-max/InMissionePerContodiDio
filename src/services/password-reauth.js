const bcrypt = require("bcryptjs");
const { db } = require("../db");

const PASSWORD_REQUIRED_MESSAGE =
  "Inserisci la password di accesso per confermare l'operazione.";
const PASSWORD_INVALID_MESSAGE =
  "Password non valida. Riprova per confermare l'operazione.";

/**
 * Verifies the current session user's login password against the stored hash.
 * Fail-closed: missing user, empty password, or mismatch all return false.
 */
async function verifySessionPassword(userId, password) {
  if (!Number.isInteger(Number(userId)) || Number(userId) <= 0) return false;
  const raw = password == null ? "" : String(password);
  if (!raw) return false;

  const user = await db.get("SELECT password_hash FROM users WHERE id = $1", [
    Number(userId),
  ]);
  if (!user || !user.password_hash) return false;

  try {
    return bcrypt.compareSync(raw, user.password_hash);
  } catch (_) {
    return false;
  }
}

function passwordGateError(password) {
  const raw = password == null ? "" : String(password);
  if (!raw) return PASSWORD_REQUIRED_MESSAGE;
  return PASSWORD_INVALID_MESSAGE;
}

/**
 * Allow only in-app list/report paths to avoid open redirects.
 */
function safeReturnTo(value, fallback) {
  const raw = String(value || "").trim();
  if (!raw.startsWith("/") || raw.startsWith("//")) return fallback;
  if (raw.startsWith("/movimenti") || raw.startsWith("/famiglie")) return raw;
  return fallback;
}

module.exports = {
  verifySessionPassword,
  passwordGateError,
  safeReturnTo,
  PASSWORD_REQUIRED_MESSAGE,
  PASSWORD_INVALID_MESSAGE,
};
