import { describe, expect, it } from "vitest";
import {
  authors,
  books,
  booksByAuthor,
  booksInCategory,
  categories,
  categoryTree,
  filterBooks,
} from "../server/data.ts";

describe("content collections resolved in data.ts", () => {
  it("resolves book references to authors, categories, parents, and series", () => {
    const ferry = books.find((book) => book.slug === "the-last-ferry");
    expect(ferry).toMatchObject({
      authorId: "aoi-tanaka",
      authorName: "Aoi Tanaka",
      categoryId: "literary-fiction",
      categoryName: "Literary fiction",
      parentCategoryId: "fiction",
      parentCategoryName: "Fiction",
      seriesId: "harbor-nights",
      seriesName: "Harbor Nights",
      volume: 1,
    });
    const salt = books.find((book) => book.slug === "salt-and-cedar");
    expect(salt?.seriesId).toBeNull();
    expect(salt?.seriesName).toBeNull();
    expect(salt?.volume).toBeNull();
    expect(books).toHaveLength(18);
    expect(books[0]?.slug).toBe("the-last-ferry");
  });

  it("counts books per author and category", () => {
    expect(authors).toHaveLength(6);
    expect(authors.every((author) => author.bookCount === 3)).toBe(true);
    expect(categories).toHaveLength(9);
    expect(categories.find((category) => category.id === "children")?.bookCount).toBe(3);
    expect(categories.find((category) => category.id === "picture-books")?.parentName).toBe(
      "Children",
    );
    expect(categories.find((category) => category.id === "children")?.parentId).toBeNull();
  });

  it("builds the two-level category tree", () => {
    const tree = categoryTree();
    expect(tree.map((node) => node.category.id)).toEqual(["fiction", "nonfiction", "children"]);
    expect(tree[0]?.children.map((child) => child.id)).toEqual([
      "literary-fiction",
      "mystery",
      "science-fiction",
    ]);
    expect(tree[2]?.children.map((child) => child.id)).toEqual(["picture-books"]);
  });

  it("finds books by author and by category or parent category", () => {
    expect(booksByAuthor("mei-hoshino").map((book) => book.slug)).toEqual([
      "the-garden-ship",
      "orbit-of-bees",
      "signal-in-the-ice",
    ]);
    expect(booksByAuthor("nobody")).toEqual([]);
    expect(booksInCategory("mystery")).toHaveLength(3);
    expect(booksInCategory("fiction")).toHaveLength(9);
    expect(booksInCategory("outdoor")).toEqual([]);
  });

  it("filters and sorts the catalog", () => {
    expect(filterBooks(books, {})).toHaveLength(18);
    expect(filterBooks(books, { q: "  " })).toHaveLength(18);
    expect(filterBooks(books, { q: "tanaka" })).toHaveLength(3);
    expect(filterBooks(books, { category: "science" })).toHaveLength(3);
    expect(filterBooks(books, { category: "nonfiction" })).toHaveLength(6);
    expect(filterBooks(books, { author: "yuki-abe", category: "fiction" })).toEqual([]);
    expect(filterBooks(books, { sort: "title" })[0]?.title).toBe("A Field Guide to Wetlands");
    expect(filterBooks(books, { sort: "year" })[0]?.slug).toBe("signal-in-the-ice");
    expect(filterBooks(books, { sort: "author" })[0]?.authorName).toBe("Aoi Tanaka");
  });
});
