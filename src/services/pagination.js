const DEFAULT_PAGE_SIZE = 25;
const ALLOWED_PAGE_SIZES = [25, 50];

function parsePositiveInt(value, fallback) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) return fallback;
  return n;
}

function parsePage(value) {
  return parsePositiveInt(value, 1);
}

function parsePageSize(value, fallback = DEFAULT_PAGE_SIZE) {
  const n = parsePositiveInt(value, fallback);
  return ALLOWED_PAGE_SIZES.includes(n) ? n : fallback;
}

function buildPagination({ page, pageSize = DEFAULT_PAGE_SIZE, totalCount }) {
  const safeTotal = Math.max(0, Number(totalCount) || 0);
  const size = Math.max(1, Number(pageSize) || DEFAULT_PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(safeTotal / size) || 1);
  const currentPage = Math.min(Math.max(1, Number(page) || 1), totalPages);
  const offset = (currentPage - 1) * size;

  return {
    page: currentPage,
    pageSize: size,
    totalCount: safeTotal,
    totalPages,
    offset,
    limit: size,
    hasPrev: currentPage > 1,
    hasNext: currentPage < totalPages && safeTotal > 0,
    showControls: safeTotal > size,
  };
}

function slicePage(items, pagination) {
  return items.slice(pagination.offset, pagination.offset + pagination.limit);
}

function buildQueryUrl(basePath, query = {}) {
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (value === undefined || value === null || value === "") return;
    params.set(key, String(value));
  });
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

function withPaginationUrls(
  pagination,
  basePath,
  query = {},
  pageParam = "page"
) {
  const baseQuery = { ...query };
  delete baseQuery[pageParam];

  const pageQuery = (page) => ({
    ...baseQuery,
    [pageParam]: page > 1 ? page : undefined,
  });

  return {
    ...pagination,
    prevUrl: buildQueryUrl(basePath, pageQuery(pagination.page - 1)),
    nextUrl: buildQueryUrl(basePath, pageQuery(pagination.page + 1)),
    pageParam,
  };
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  ALLOWED_PAGE_SIZES,
  parsePage,
  parsePageSize,
  buildPagination,
  slicePage,
  buildQueryUrl,
  withPaginationUrls,
};
