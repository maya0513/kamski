import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import { paginateQuery, paginatedOutput, paginationQuery } from "./pagination.ts";

describe("endpoint pagination parts", () => {
  it("declares coerced page and perPage query fields with a declared maximum", () => {
    const query = v.object({ ...paginationQuery({ defaultPerPage: 3, maxPerPage: 50 }) });
    expect(query.run({ page: "2", perPage: "10" })).toEqual({
      ok: true,
      value: { page: 2, perPage: 10 },
    });
    expect(query.run({})).toEqual({ ok: true, value: {} });
    expect(query.run({ perPage: "51" }).ok).toBe(false);
    expect(query.run({ page: "0" }).ok).toBe(false);
    expect(v.object({ ...paginationQuery() }).run({ perPage: "100" }).ok).toBe(true);
    expect(v.object({ ...paginationQuery() }).run({ perPage: "101" }).ok).toBe(false);
  });

  it("declares the paginated output shape around the item schema", () => {
    const output = paginatedOutput(v.object({ id: v.string() }));
    expect(
      output.run({ items: [{ id: "a" }], page: 1, perPage: 20, total: 1, totalPages: 1 }),
    ).toEqual({
      ok: true,
      value: { items: [{ id: "a" }], page: 1, perPage: 20, total: 1, totalPages: 1 },
    });
    expect(output.run({ items: [], page: 1, perPage: 20, total: 0, totalPages: 0 }).ok).toBe(true);
    expect(output.run({ items: [], page: 0, perPage: 20, total: 0, totalPages: 0 }).ok).toBe(false);
  });

  it("applies the declared defaults when the query omits page and perPage", () => {
    expect(paginateQuery([1, 2, 3, 4], {}, { defaultPerPage: 3, maxPerPage: 50 })).toEqual({
      items: [1, 2, 3],
      page: 1,
      perPage: 3,
      total: 4,
      totalPages: 2,
    });
    expect(paginateQuery([1, 2, 3], { page: 2, perPage: 2 })).toEqual({
      items: [3],
      page: 2,
      perPage: 2,
      total: 3,
      totalPages: 2,
    });
    expect(paginateQuery([], {})).toEqual({
      items: [],
      page: 1,
      perPage: 20,
      total: 0,
      totalPages: 0,
    });
  });

  it("rejects declarations and queries outside the declared bounds", () => {
    expect(() => paginationQuery(null as never)).toThrow(
      "pagination options must declare defaultPerPage and maxPerPage",
    );
    expect(() => paginationQuery([] as never)).toThrow(
      "pagination options must declare defaultPerPage and maxPerPage",
    );
    expect(() => paginationQuery({ nope: 1 } as never)).toThrow(
      'pagination options has an unknown field "nope"',
    );
    expect(() => paginationQuery({ defaultPerPage: 0 })).toThrow(
      "pagination defaultPerPage must be a positive integer",
    );
    expect(() => paginationQuery({ defaultPerPage: 1.5 })).toThrow(
      "pagination defaultPerPage must be a positive integer",
    );
    expect(() => paginationQuery({ maxPerPage: 0 })).toThrow(
      "pagination maxPerPage must be a positive integer",
    );
    expect(() => paginationQuery({ defaultPerPage: 51, maxPerPage: 50 })).toThrow(
      "pagination defaultPerPage must not exceed maxPerPage",
    );
    expect(() => paginateQuery([1], null as never)).toThrow(
      "pagination query must declare page and perPage",
    );
    expect(() => paginateQuery([1], [] as never)).toThrow(
      "pagination query must declare page and perPage",
    );
    expect(() => paginateQuery([1], { perPage: 51 }, { maxPerPage: 50 })).toThrow(
      "pagination perPage must not exceed maxPerPage 50",
    );
    expect(() => paginateQuery([1], { page: 0 })).toThrow(
      "paginate page must be a positive integer",
    );
  });
});

describe("pagination exact boundaries", () => {
  it("accepts one as both bounds and perPage at the maximum", () => {
    expect(paginationQuery({ defaultPerPage: 1, maxPerPage: 1 })).toBeDefined();
    expect(paginateQuery([1, 2], { perPage: 50 }, { maxPerPage: 50 }).perPage).toBe(50);
    expect(() => paginationQuery((() => {}) as never)).toThrow(TypeError);
    expect(() => paginateQuery([1], (() => {}) as never)).toThrow(TypeError);
  });

  it("rejects fractional page, perPage, and output counts", () => {
    const query = v.object({ ...paginationQuery() });
    expect(query.run({ page: "1.5" }).ok).toBe(false);
    expect(query.run({ perPage: "1.5" }).ok).toBe(false);
    const output = paginatedOutput(v.object({ id: v.string() }));
    const base = { items: [], page: 1, perPage: 20, total: 0, totalPages: 0 };
    expect(output.run({ ...base, page: 1.5 }).ok).toBe(false);
    expect(output.run({ ...base, perPage: 1.5 }).ok).toBe(false);
    expect(output.run({ ...base, total: 0.5 }).ok).toBe(false);
    expect(output.run({ ...base, totalPages: 0.5 }).ok).toBe(false);
    expect(output.run({ ...base, total: -1 }).ok).toBe(false);
    expect(output.run({ ...base, totalPages: -1 }).ok).toBe(false);
  });
});
