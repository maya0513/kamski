export type Genre = "essay" | "fiction" | "poetry";

export interface Book {
  author: string;
  finished: boolean;
  genre: Genre;
  pages: number;
  slug: string;
  title: string;
}

export const books: Book[] = [
  {
    author: "Aoi Tanaka",
    finished: true,
    genre: "fiction",
    pages: 212,
    slug: "the-last-ferry",
    title: "The Last Ferry",
  },
  {
    author: "Ren Mori",
    finished: false,
    genre: "essay",
    pages: 144,
    slug: "walking-the-ridge",
    title: "Walking the Ridge",
  },
  {
    author: "Mei Sato",
    finished: true,
    genre: "poetry",
    pages: 88,
    slug: "salt-marsh-poems",
    title: "Salt Marsh Poems",
  },
];

export interface BookFilter {
  finished?: boolean;
  genre?: Genre;
}

export function filterBooks(list: Book[], filter: BookFilter): Book[] {
  return list.filter((book) => {
    if (filter.genre !== undefined && book.genre !== filter.genre) {
      return false;
    }
    if (filter.finished !== undefined && book.finished !== filter.finished) {
      return false;
    }
    return true;
  });
}
