export interface PaginateOptions {
  page: number;
  perPage: number;
}

export interface Paginated<T> {
  items: T[];
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
}

export function paginate<T>(items: readonly T[], options: PaginateOptions): Paginated<T> {
  if (!Array.isArray(items)) {
    throw new TypeError("paginate items must be an array");
  }
  const candidate: unknown = options;
  if (typeof candidate !== "object" || candidate === null) {
    throw new TypeError("paginate options must declare page and perPage");
  }
  const { page, perPage } = options;
  if (!Number.isInteger(page) || page < 1) {
    throw new Error("paginate page must be a positive integer");
  }
  if (!Number.isInteger(perPage) || perPage < 1) {
    throw new Error("paginate perPage must be a positive integer");
  }
  const total = items.length;
  const start = (page - 1) * perPage;
  return {
    items: start >= total ? [] : items.slice(start, start + perPage),
    page,
    perPage,
    total,
    totalPages: Math.ceil(total / perPage),
  };
}

export function extraPageNumbers(totalPages: number): number[] {
  if (!Number.isInteger(totalPages) || totalPages < 0) {
    throw new Error("extraPageNumbers totalPages must be a non-negative integer");
  }
  return Array.from({ length: Math.max(0, totalPages - 1) }, (_value, index) => index + 2);
}
