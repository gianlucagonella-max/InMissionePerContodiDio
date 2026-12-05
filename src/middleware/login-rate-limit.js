const DEFAULT_MAX_FAILURES = 5;
const DEFAULT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_LOCKOUT_MS = 15 * 60 * 1000;

const LOCKOUT_MESSAGE =
  "Troppi tentativi di accesso falliti. Riprova tra qualche minuto.";

function normalizeUsername(username) {
  return String(username || "")
    .trim()
    .toLowerCase();
}

function clientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}

function createLoginRateLimiter(options = {}) {
  const maxFailures = options.maxFailures ?? DEFAULT_MAX_FAILURES;
  const windowMs = options.windowMs ?? DEFAULT_WINDOW_MS;
  const lockoutMs = options.lockoutMs ?? DEFAULT_LOCKOUT_MS;
  /** @type {Map<string, { failures: number, firstFailureAt: number, lockedUntil: number | null }>} */
  const store = new Map();

  function keyFor(req, username) {
    return `${clientIp(req)}|${normalizeUsername(username)}`;
  }

  function prune(entry, now) {
    if (entry.lockedUntil && entry.lockedUntil <= now) {
      return null;
    }
    if (!entry.lockedUntil && now - entry.firstFailureAt > windowMs) {
      return null;
    }
    return entry;
  }

  function getEntry(key, now = Date.now()) {
    const current = store.get(key);
    if (!current) return null;
    const kept = prune(current, now);
    if (!kept) {
      store.delete(key);
      return null;
    }
    return kept;
  }

  function check(req, res, next) {
    const username = normalizeUsername(req.body?.username);
    const key = keyFor(req, username);
    const now = Date.now();
    const entry = getEntry(key, now);
    if (entry?.lockedUntil && entry.lockedUntil > now) {
      return res.status(429).render("login", {
        title: "Login",
        error: LOCKOUT_MESSAGE,
      });
    }
    return next();
  }

  function recordFailure(req, username) {
    const key = keyFor(req, username);
    const now = Date.now();
    let entry = getEntry(key, now);
    if (!entry) {
      entry = { failures: 0, firstFailureAt: now, lockedUntil: null };
    }
    entry.failures += 1;
    if (entry.failures >= maxFailures) {
      entry.lockedUntil = now + lockoutMs;
    }
    store.set(key, entry);
    return entry;
  }

  function clear(req, username) {
    store.delete(keyFor(req, username));
  }

  function resetStore() {
    store.clear();
  }

  function getState(req, username) {
    return getEntry(keyFor(req, username));
  }

  return {
    check,
    recordFailure,
    clear,
    resetStore,
    getState,
    LOCKOUT_MESSAGE,
    clientIp,
  };
}

module.exports = {
  createLoginRateLimiter,
  LOCKOUT_MESSAGE,
};
