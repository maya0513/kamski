import { assertPositiveInteger } from "./assert.ts";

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
  const declared: unknown = options;
  if (typeof declared !== "object" || declared === null) {
    throw new TypeError("paginate options must declare page and perPage");
  }
  const { page, perPage } = options;
  assertPositiveInteger("paginate page", page);
  assertPositiveInteger("paginate perPage", perPage);
  const total = items.length;
  const start = (page - 1) * perPage;
  return {
    items: items.slice(start, start + perPage),
    page,
    perPage,
    total,
    totalPages: Math.ceil(total / perPage),
  };
}
