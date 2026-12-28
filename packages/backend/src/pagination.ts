import { v, type Schema } from "@kamski-js/validation";

export interface PaginationOptions {
  defaultPerPage?: number | undefined;
  maxPerPage?: number | undefined;
}

export interface PaginationQuery {
  page?: number | undefined;
  perPage?: number | undefined;
}

export interface Paginated<Item> {
  items: Item[];
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveOptions(options: PaginationOptions | undefined): {
  defaultPerPage: number;
  maxPerPage: number;
} {
  if (options !== undefined && !isRecord(options)) {
    throw new TypeError("pagination options must declare defaultPerPage and maxPerPage");
  }
  for (const key of Object.keys(options ?? {})) {
    if (key !== "defaultPerPage" && key !== "maxPerPage") {
      throw new Error(`pagination options has an unknown field "${key}"`);
    }
  }
  const defaultPerPage: number = (options as PaginationOptions | undefined)?.defaultPerPage ?? 20;
  const maxPerPage: number = (options as PaginationOptions | undefined)?.maxPerPage ?? 100;
  if (!Number.isInteger(defaultPerPage) || defaultPerPage <= 0) {
    throw new Error("pagination defaultPerPage must be a positive integer");
  }
  if (!Number.isInteger(maxPerPage) || maxPerPage <= 0) {
    throw new Error("pagination maxPerPage must be a positive integer");
  }
  if (defaultPerPage > maxPerPage) {
    throw new Error("pagination defaultPerPage must not exceed maxPerPage");
  }
  return { defaultPerPage, maxPerPage };
}

export function paginationQuery(options?: PaginationOptions): {
  page: Schema<number | undefined, string | undefined>;
  perPage: Schema<number | undefined, string | undefined>;
} {
  const { maxPerPage } = resolveOptions(options);
  return {
    page: v.optional(v.coerce.number({ int: true, min: 1 })),
    perPage: v.optional(v.coerce.number({ int: true, max: maxPerPage, min: 1 })),
  };
}

export function paginatedOutput<Item>(item: Schema<Item>): Schema<Paginated<Item>> {
  return v.object({
    items: v.array(item),
    page: v.number({ int: true, min: 1 }),
    perPage: v.number({ int: true, min: 1 }),
    total: v.number({ int: true, min: 0 }),
    totalPages: v.number({ int: true, min: 0 }),
  }) as Schema<Paginated<Item>>;
}

export function paginateQuery<Item>(
  items: readonly Item[],
  query: PaginationQuery,
  options?: PaginationOptions,
): Paginated<Item> {
  if (!isRecord(query)) {
    throw new TypeError("pagination query must declare page and perPage");
  }
  const { defaultPerPage, maxPerPage } = resolveOptions(options);
  const page: number = (query as PaginationQuery).page ?? 1;
  const perPage: number = (query as PaginationQuery).perPage ?? defaultPerPage;
  if (!Number.isInteger(page) || page <= 0) {
    throw new Error("paginate page must be a positive integer");
  }
  if (!Number.isInteger(perPage) || perPage <= 0) {
    throw new Error("paginate perPage must be a positive integer");
  }
  if (perPage > maxPerPage) {
    throw new Error(`pagination perPage must not exceed maxPerPage ${maxPerPage}`);
  }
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
