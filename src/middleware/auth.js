function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect("/login");
  return next();
}

function requireWriteRole(req, res, next) {
  if (!req.session.user) return res.redirect("/login");
  if (req.session.user.role !== "modifica") {
    return res.status(403).render("forbidden", {
      title: "Azione non consentita",
      message:
        "Il profilo consultazione non può effettuare modifiche. Accedi con profilo modifica.",
      user: req.session.user,
    });
  }
  return next();
}

module.exports = {
  requireAuth,
  requireWriteRole,
};
