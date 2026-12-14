import { defineServer } from "@kamski-js/frontend";
import { books, type Book } from "./server/data.ts";

export interface AppCtx {
  books: Book[];
}

export function createCtx(): AppCtx {
  return { books: books.map((book) => ({ ...book })) };
}

export default defineServer<AppCtx>({ createCtx });
