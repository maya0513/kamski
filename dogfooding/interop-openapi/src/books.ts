import { createMemorySessionStore } from "@kamski-js/stores";
import { createSessionManager, type SessionManager } from "@kamski-js/backend";

export type Genre = "essay" | "fiction" | "poetry";

export interface Book {
  author: string;
  finished: boolean;
  genre: Genre;
  pages: number;
  rating: number | null;
  series: string | null;
  slug: string;
  subtitle?: string;
  tags: string[];
  title: string;
}

export interface SessionData {
  name: string;
}

export interface AppCtx {
  books: Book[];
}

export const sessions: SessionManager<SessionData> = createSessionManager<SessionData>({
  cookieName: "openapi_session",
  secret: "interop-openapi-development-secret",
  store: createMemorySessionStore<SessionData>(),
  ttlSeconds: 3600,
});

export const seedBooks: Book[] = [
  {
    author: "Aoi Tanaka",
    finished: true,
    genre: "fiction",
    pages: 212,
    rating: 5,
    series: "Harbor Nights",
    slug: "the-last-ferry",
    subtitle: "A harbor novel",
    tags: ["sea", "winter"],
    title: "The Last Ferry",
  },
  {
    author: "Ren Mori",
    finished: false,
    genre: "essay",
    pages: 144,
    rating: null,
    series: null,
    slug: "walking-the-ridge",
    tags: ["mountains"],
    title: "Walking the Ridge",
  },
  {
    author: "Mei Sato",
    finished: true,
    genre: "poetry",
    pages: 88,
    rating: 4,
    series: null,
    slug: "salt-marsh-poems",
    tags: ["sea", "birds"],
    title: "Salt Marsh Poems",
  },
];

export function createCtx(): AppCtx {
  return { books: seedBooks.map((book) => ({ ...book, tags: [...book.tags] })) };
}

export interface BookFilter {
  finished?: boolean;
  genre?: Genre;
  minPages?: number;
  q?: string;
  tags?: string[];
}

export function filterBooks(list: Book[], filter: BookFilter): Book[] {
  return list.filter((book) => {
    if (filter.genre !== undefined && book.genre !== filter.genre) {
      return false;
    }
    if (filter.finished !== undefined && book.finished !== filter.finished) {
      return false;
    }
    if (filter.minPages !== undefined && book.pages < filter.minPages) {
      return false;
    }
    if (filter.q !== undefined && !book.title.toLowerCase().includes(filter.q.toLowerCase())) {
      return false;
    }
    if (filter.tags !== undefined && !filter.tags.every((tag) => book.tags.includes(tag))) {
      return false;
    }
    return true;
  });
}

export function slugify(title: string): string {
  return title
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "");
}
