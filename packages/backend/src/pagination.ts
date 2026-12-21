import { paginate, type Paginated } from "@kamski-js/core";
import { v, type OptionalSchema, type Schema, type StandardSchema } from "@kamski-js/validation";

export interface PaginationEndpointOptions {
  defaultPerPage?: number;
  maxPerPage?: number;
}

export interface PaginationQuery {
  page?: number | undefined;
  perPage?: number | undefined;
}

const DEFAULT_PER_PAGE = 20;
const DEFAULT_MAX_PER_PAGE = 100;

function resolveOptions(options: PaginationEndpointOptions | undefined): {
  defaultPerPage: number;
  maxPerPage: number;
} {
  const declared: unknown = options;
  if (declared !== undefined) {
    if (typeof declared !== "object" || declared === null || Array.isArray(declared)) {
      throw new TypeError("pagination options must declare defaultPerPage and maxPerPage");
    }
    for (const key of Object.keys(declared)) {
      if (key !== "defaultPerPage" && key !== "maxPerPage") {
        throw new Error(
          `pagination options has an unknown field "${key}": known fields are defaultPerPage, maxPerPage`,
        );
      }
    }
  }
  const defaultPerPage = options?.defaultPerPage ?? DEFAULT_PER_PAGE;
  const maxPerPage = options?.maxPerPage ?? DEFAULT_MAX_PER_PAGE;
  if (!Number.isInteger(defaultPerPage) || defaultPerPage < 1) {
    throw new Error("pagination defaultPerPage must be a positive integer");
  }
  if (!Number.isInteger(maxPerPage) || maxPerPage < 1) {
    throw new Error("pagination maxPerPage must be a positive integer");
  }
  if (defaultPerPage > maxPerPage) {
    throw new Error("pagination defaultPerPage must not exceed maxPerPage");
  }
  return { defaultPerPage, maxPerPage };
}

export function paginationQuery(options?: PaginationEndpointOptions): {
  page: OptionalSchema<number, string>;
  perPage: OptionalSchema<number, string>;
} {
  const { maxPerPage } = resolveOptions(options);
  return {
    page: v.optional(v.coerce.number({ int: true, min: 1 })),
    perPage: v.optional(v.coerce.number({ int: true, max: maxPerPage, min: 1 })),
  };
}

export function paginatedOutput<T>(item: Schema<T>): StandardSchema<Paginated<T>, Paginated<T>> {
  return v.object({
    items: v.array(item),
    page: v.number({ int: true, min: 1 }),
    perPage: v.number({ int: true, min: 1 }),
    total: v.number({ int: true, min: 0 }),
    totalPages: v.number({ int: true, min: 0 }),
  });
}

export function paginateQuery<T>(
  items: readonly T[],
  query: PaginationQuery,
  options?: PaginationEndpointOptions,
): Paginated<T> {
  const { defaultPerPage, maxPerPage } = resolveOptions(options);
  const declared: unknown = query;
  if (typeof declared !== "object" || declared === null || Array.isArray(declared)) {
    throw new TypeError("pagination query must declare page and perPage");
  }
  const perPage = query.perPage ?? defaultPerPage;
  if (Number.isInteger(perPage) && perPage > maxPerPage) {
    throw new Error(`pagination perPage must not exceed maxPerPage ${maxPerPage}`);
  }
  return paginate(items, { page: query.page ?? 1, perPage });
}
