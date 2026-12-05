const crypto = require("crypto");

const CSRF_FIELD = "_csrf";
const CSRF_ERROR =
  "Token di sicurezza non valido o scaduto. Ricarica la pagina e riprova.";

function createToken() {
  return crypto.randomBytes(32).toString("hex");
}

function ensureCsrfToken(req, res, next) {
  if (!req.session) return next();
  if (!req.session.csrfToken) {
    req.session.csrfToken = createToken();
  }
  res.locals.csrfToken = req.session.csrfToken;
  res.locals.csrfField = CSRF_FIELD;
  return next();
}

function verifyCsrf(req, res, next) {
  const method = String(req.method || "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return next();
  }

  const expected = req.session?.csrfToken;
  const provided = req.body?.[CSRF_FIELD];
  if (
    !expected ||
    !provided ||
    typeof provided !== "string" ||
    !timingSafeEqual(expected, provided)
  ) {
    const wantsHtml = String(req.accepts(["html", "json"]) || "html") === "html";
    if (wantsHtml && req.path === "/login") {
      return res.status(403).render("login", {
        title: "Login",
        error: CSRF_ERROR,
      });
    }
    return res.status(403).send(CSRF_ERROR);
  }
  return next();
}

function timingSafeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  ensureCsrfToken,
  verifyCsrf,
  CSRF_FIELD,
  CSRF_ERROR,
  createToken,
};
