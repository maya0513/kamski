import { describe, expect, it } from "vite-plus/test";
import { extraPageNumbers, paginate } from "./pagination.ts";

const items = [1, 2, 3, 4, 5, 6, 7];

describe("paginate", () => {
  it("returns the requested slice with the total and page count", () => {
    expect(paginate(items, { page: 1, perPage: 3 })).toEqual({
      items: [1, 2, 3],
      page: 1,
      perPage: 3,
      total: 7,
      totalPages: 3,
    });
    expect(paginate(items, { page: 2, perPage: 3 }).items).toEqual([4, 5, 6]);
    expect(paginate(items, { page: 3, perPage: 3 }).items).toEqual([7]);
  });

  it("counts an exact multiple without an extra empty page", () => {
    const result = paginate([1, 2, 3, 4], { page: 2, perPage: 2 });
    expect(result.items).toEqual([3, 4]);
    expect(result.totalPages).toBe(2);
  });

  it("reports zero pages for an empty list", () => {
    expect(paginate([], { page: 1, perPage: 10 })).toEqual({
      items: [],
      page: 1,
      perPage: 10,
      total: 0,
      totalPages: 0,
    });
  });

  it("answers an empty slice past the end and echoes the requested page", () => {
    expect(paginate(items, { page: 4, perPage: 3 })).toEqual({
      items: [],
      page: 4,
      perPage: 3,
      total: 7,
      totalPages: 3,
    });
    expect(paginate([], { page: 3, perPage: 10 })).toEqual({
      items: [],
      page: 3,
      perPage: 10,
      total: 0,
      totalPages: 0,
    });
    expect(paginate(items, { page: Number.MAX_SAFE_INTEGER, perPage: 3 }).items).toEqual([]);
  });

  it("accepts a page size larger than the list and a page size of one", () => {
    expect(paginate(items, { page: 1, perPage: 100 }).items).toEqual(items);
    expect(paginate(items, { page: 1, perPage: 100 }).totalPages).toBe(1);
    expect(paginate(items, { page: 7, perPage: 1 }).items).toEqual([7]);
    expect(paginate(items, { page: 7, perPage: 1 }).totalPages).toBe(7);
  });

  it("concatenates back to the whole list page by page", () => {
    for (const perPage of [1, 2, 3, 7, 8]) {
      const { totalPages } = paginate(items, { page: 1, perPage });
      const joined = Array.from({ length: totalPages }, (_value, index) =>
        paginate(items, { page: index + 1, perPage }),
      ).flatMap((result) => result.items);
      expect(joined).toEqual(items);
    }
  });

  it("does not mutate the input and returns a fresh slice", () => {
    const input = [...items];
    const result = paginate(input, { page: 1, perPage: 100 });
    expect(input).toEqual(items);
    expect(result.items).not.toBe(input);
  });

  it("rejects pages and page sizes that are not positive integers", () => {
    for (const page of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => paginate(items, { page, perPage: 3 })).toThrow(
        "paginate page must be a positive integer",
      );
    }
    for (const perPage of [0, -3, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => paginate(items, { page: 1, perPage })).toThrow(
        "paginate perPage must be a positive integer",
      );
    }
  });

  it("rejects values that are not an item array and options object", () => {
    expect(() => paginate("items" as never, { page: 1, perPage: 3 })).toThrow(
      "paginate items must be an array",
    );
    expect(() => paginate(items, null as never)).toThrow(
      "paginate options must declare page and perPage",
    );
    expect(() => paginate(items, undefined as never)).toThrow(
      "paginate options must declare page and perPage",
    );
    expect(() => paginate(items, {} as never)).toThrow("paginate page must be a positive integer");
  });
});

describe("extraPageNumbers", () => {
  it("lists every page after the first", () => {
    expect(extraPageNumbers(2)).toEqual([2]);
    expect(extraPageNumbers(5)).toEqual([2, 3, 4, 5]);
  });

  it("lists nothing when there is at most one page", () => {
    expect(extraPageNumbers(0)).toEqual([]);
    expect(extraPageNumbers(1)).toEqual([]);
  });

  it("rejects page counts that are not non-negative integers", () => {
    for (const totalPages of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => extraPageNumbers(totalPages)).toThrow(
        "extraPageNumbers totalPages must be a non-negative integer",
      );
    }
  });
});
