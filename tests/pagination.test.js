const {
  parsePage,
  parsePageSize,
  buildPagination,
  slicePage,
  buildQueryUrl,
  withPaginationUrls,
  DEFAULT_PAGE_SIZE,
} = require("../src/services/pagination");

describe("pagination helpers", () => {
  it("parses page and page size with safe defaults", () => {
    expect(parsePage(undefined)).toBe(1);
    expect(parsePage("0")).toBe(1);
    expect(parsePage("3")).toBe(3);
    expect(parsePageSize(undefined)).toBe(DEFAULT_PAGE_SIZE);
    expect(parsePageSize("50")).toBe(50);
    expect(parsePageSize("12")).toBe(DEFAULT_PAGE_SIZE);
  });

  it("builds pagination metadata and slices rows", () => {
    const pagination = buildPagination({ page: 2, pageSize: 25, totalCount: 60 });
    expect(pagination).toMatchObject({
      page: 2,
      pageSize: 25,
      totalCount: 60,
      totalPages: 3,
      offset: 25,
      limit: 25,
      hasPrev: true,
      hasNext: true,
      showControls: true,
    });
    expect(slicePage([...Array(60).keys()], pagination)).toEqual(
      [...Array(25).keys()].map((n) => n + 25)
    );
  });

  it("clamps out-of-range pages and hides controls for short lists", () => {
    const shortList = buildPagination({ page: 9, pageSize: 25, totalCount: 10 });
    expect(shortList.page).toBe(1);
    expect(shortList.showControls).toBe(false);
    expect(shortList.hasNext).toBe(false);
  });

  it("builds query urls preserving filters", () => {
    expect(buildQueryUrl("/movimenti", { page: 2 })).toBe("/movimenti?page=2");
    expect(
      buildQueryUrl("/famiglie/3/report", { year: 2027, page: 2 })
    ).toBe("/famiglie/3/report?year=2027&page=2");
    expect(buildQueryUrl("/", { year: 2027 })).toBe("/?year=2027");
  });

  it("attaches prev/next urls and omits page=1", () => {
    const pagination = withPaginationUrls(
      buildPagination({ page: 2, totalCount: 60 }),
      "/movimenti",
      {}
    );
    expect(pagination.prevUrl).toBe("/movimenti");
    expect(pagination.nextUrl).toBe("/movimenti?page=3");
  });
});
