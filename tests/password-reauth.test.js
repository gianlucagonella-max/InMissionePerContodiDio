const {
  safeReturnTo,
  passwordGateError,
  PASSWORD_REQUIRED_MESSAGE,
  PASSWORD_INVALID_MESSAGE,
} = require("../src/services/password-reauth");

describe("password-reauth helpers", () => {
  it("accepts only in-app return paths", () => {
    expect(safeReturnTo("/movimenti", "/x")).toBe("/movimenti");
    expect(safeReturnTo("/famiglie/3/report?year=2027", "/x")).toBe(
      "/famiglie/3/report?year=2027"
    );
    expect(safeReturnTo("//evil.example", "/movimenti")).toBe("/movimenti");
    expect(safeReturnTo("https://evil.example", "/movimenti")).toBe("/movimenti");
    expect(safeReturnTo("/login", "/movimenti")).toBe("/movimenti");
    expect(safeReturnTo("", "/famiglie")).toBe("/famiglie");
  });

  it("returns clear Italian messages without leaking extra detail", () => {
    expect(passwordGateError("")).toBe(PASSWORD_REQUIRED_MESSAGE);
    expect(passwordGateError(null)).toBe(PASSWORD_REQUIRED_MESSAGE);
    expect(passwordGateError("wrong")).toBe(PASSWORD_INVALID_MESSAGE);
  });
});
