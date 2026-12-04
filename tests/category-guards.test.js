const { getCategoryUsage, canDeleteCategory } = require("../src/services/category-guards");

describe("category deletion guards", () => {
  it("prevents delete when category is referenced", async () => {
    const fakeDb = {
      async get(query) {
        if (query.includes("movements")) return { count: 1 };
        return { count: 0 };
      },
    };
    const usage = await getCategoryUsage(fakeDb, 10);
    expect(canDeleteCategory(usage)).toBe(false);
  });

  it("allows delete when category has no references", async () => {
    const fakeDb = {
      async get() {
        return { count: 0 };
      },
    };
    const usage = await getCategoryUsage(fakeDb, 99);
    expect(canDeleteCategory(usage)).toBe(true);
  });
});
