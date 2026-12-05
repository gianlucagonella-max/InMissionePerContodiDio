const helmet = require("helmet");

/**
 * Security headers suitable for EJS + static CSS/JS + Google Fonts.
 * HSTS is enabled only in production (HTTPS expected at the host edge).
 */
function securityHeaders({ isProduction }) {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        imgSrc: ["'self'", "data:"],
        styleSrc: ["'self'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        scriptSrc: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: isProduction ? [] : null,
      },
    },
    frameguard: { action: "deny" },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    hsts: isProduction
      ? { maxAge: 15552000, includeSubDomains: false, preload: false }
      : false,
    crossOriginEmbedderPolicy: false,
  });
}

module.exports = { securityHeaders };
