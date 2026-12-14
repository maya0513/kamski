import { getCollection, type Entry } from "./.kamski/content.ts";

export type Role = "librarian" | "member";

export interface User {
  email: string;
  id: string;
  name: string;
  passwordEnv: string;
  passwordHash: string;
  role: Role;
}

export const users: User[] = [
  {
    email: "librarian@library.example",
    id: "u-librarian",
    name: "June Park",
    passwordEnv: "DEMO_LIBRARIAN_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$JVDpYOOfvEyNkbBsr47lsw$bK3sAkJWtIqXtedkvpNJG7b40GpC2Mnctf6WNhHmNk4",
    role: "librarian",
  },
  {
    email: "mina@library.example",
    id: "u-mina",
    name: "Mina Sato",
    passwordEnv: "DEMO_MEMBER_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$oWEb9SeJjChPTqPmCTAcIQ$xhFu4nwWhOTxL7cU0FoqUBWb_CqKDIsS8pZWNJ2naj4",
    role: "member",
  },
  {
    email: "theo@library.example",
    id: "u-theo",
    name: "Theo Lind",
    passwordEnv: "DEMO_MEMBER_PASSWORD",
    passwordHash:
      "pbkdf2-sha256$100000$prKtOI06EEU7MVa2XT3NQQ$xORxzIeOGnBtAP0bVT4uMux4PLNF-RGFDlIVAYOdWzk",
    role: "member",
  },
];

export type AuthorEntry = Entry<"authors">;
export type CategoryEntry = Entry<"categories">;
export type SeriesEntry = Entry<"series">;
export type BookFormat = Entry<"books">["data"]["format"];

export interface Author {
  bio: string;
  born: number;
  bookCount: number;
  id: string;
  name: string;
}

export interface Category {
  bookCount: number;
  description: string;
  id: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
}

export interface Book {
  authorId: string;
  authorName: string;
  categoryId: string;
  categoryName: string;
  copies: number;
  format: BookFormat;
  pages: number;
  parentCategoryId: string;
  parentCategoryName: string;
  seriesId: string | null;
  seriesName: string | null;
  slug: string;
  summary: string;
  title: string;
  volume: number | null;
  year: number;
}

const authorById = new Map(getCollection("authors").map((entry) => [entry.id, entry]));
const categoryById = new Map(getCollection("categories").map((entry) => [entry.id, entry]));
const seriesById = new Map(getCollection("series").map((entry) => [entry.id, entry]));

export const books: Book[] = getCollection("books")
  .toSorted((a, b) => a.data.position - b.data.position)
  .map((entry) => {
    const author = authorById.get(entry.data.author.id) as AuthorEntry;
    const category = categoryById.get(entry.data.category.id) as CategoryEntry;
    const parent = categoryById.get((category.data.parent as { id: string }).id) as CategoryEntry;
    const series =
      entry.data.series === undefined
        ? undefined
        : (seriesById.get(entry.data.series.id) as SeriesEntry);
    return {
      authorId: author.id,
      authorName: author.data.name,
      categoryId: category.id,
      categoryName: category.data.name,
      copies: entry.data.copies,
      format: entry.data.format,
      pages: entry.data.pages,
      parentCategoryId: parent.id,
      parentCategoryName: parent.data.name,
      seriesId: series?.id ?? null,
      seriesName: series?.data.name ?? null,
      slug: entry.id,
      summary: entry.data.summary,
      title: entry.data.title,
      volume: entry.data.volume ?? null,
      year: entry.data.year,
    };
  });

export const authors: Author[] = getCollection("authors")
  .toSorted((a, b) => a.data.position - b.data.position)
  .map((entry) => ({
    bio: entry.data.bio,
    born: entry.data.born,
    bookCount: books.filter((book) => book.authorId === entry.id).length,
    id: entry.id,
    name: entry.data.name,
  }));

export const categories: Category[] = getCollection("categories")
  .toSorted((a, b) => a.data.position - b.data.position)
  .map((entry) => {
    const parent =
      entry.data.parent === undefined ? undefined : categoryById.get(entry.data.parent.id);
    return {
      bookCount: books.filter(
        (book) => book.categoryId === entry.id || book.parentCategoryId === entry.id,
      ).length,
      description: entry.data.description,
      id: entry.id,
      name: entry.data.name,
      parentId: parent?.id ?? null,
      parentName: parent?.data.name ?? null,
    };
  });

export interface CategoryNode {
  category: Category;
  children: Category[];
}

export function categoryTree(): CategoryNode[] {
  return categories
    .filter((category) => category.parentId === null)
    .map((category) => ({
      category,
      children: categories.filter((child) => child.parentId === category.id),
    }));
}

export function booksByAuthor(authorId: string): Book[] {
  return books.filter((book) => book.authorId === authorId);
}

export function booksInCategory(categoryId: string): Book[] {
  return books.filter(
    (book) => book.categoryId === categoryId || book.parentCategoryId === categoryId,
  );
}

export type BookSort = "author" | "title" | "year";

export interface BookQuery {
  author?: string | undefined;
  category?: string | undefined;
  q?: string | undefined;
  sort?: BookSort | undefined;
}

export function filterBooks(catalog: Book[], query: BookQuery): Book[] {
  const needle = (query.q ?? "").trim().toLowerCase();
  const items = catalog.filter((book) => {
    if (
      query.category !== undefined &&
      book.categoryId !== query.category &&
      book.parentCategoryId !== query.category
    ) {
      return false;
    }
    if (query.author !== undefined && book.authorId !== query.author) {
      return false;
    }
    if (
      needle !== "" &&
      !`${book.title} ${book.authorName} ${book.seriesName ?? ""}`.toLowerCase().includes(needle)
    ) {
      return false;
    }
    return true;
  });
  const sorted = [...items];
  switch (query.sort ?? "title") {
    case "author":
      return sorted.sort(
        (a, b) => a.authorName.localeCompare(b.authorName) || a.title.localeCompare(b.title),
      );
    case "year":
      return sorted.sort((a, b) => b.year - a.year || a.title.localeCompare(b.title));
    case "title":
      return sorted.sort((a, b) => a.title.localeCompare(b.title));
  }
}
