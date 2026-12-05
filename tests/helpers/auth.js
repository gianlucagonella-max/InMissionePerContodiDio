function extractCsrfToken(html) {
  const match = String(html).match(/name="_csrf"\s+value="([^"]+)"/);
  if (!match) {
    throw new Error("Token CSRF non trovato nella pagina");
  }
  return match[1];
}

async function loginAs(agent, username, password) {
  const loginPage = await agent.get("/login").expect(200);
  const csrf = extractCsrfToken(loginPage.text);
  await agent
    .post("/login")
    .type("form")
    .send({ username, password, _csrf: csrf })
    .expect(302);
  return agent;
}

async function csrfFromPage(agent, path) {
  const page = await agent.get(path).expect(200);
  return extractCsrfToken(page.text);
}

module.exports = {
  extractCsrfToken,
  loginAs,
  csrfFromPage,
};
