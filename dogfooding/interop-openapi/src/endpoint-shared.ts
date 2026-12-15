import { v } from "@kamski-js/validation";
import { sessions } from "./books.ts";

export const genreSchema = v.union([v.literal("essay"), v.literal("fiction"), v.literal("poetry")]);

export const bookOutput = v.object({
  author: v.string(),
  finished: v.boolean(),
  genre: genreSchema,
  pages: v.number({ int: true }),
  rating: v.union([v.number(), v.null()]),
  series: v.union([v.string(), v.null()]),
  slug: v.string(),
  subtitle: v.optional(v.string()),
  tags: v.array(v.string()),
  title: v.string(),
});

export const session = sessions.sessionRequirement();
export const csrf = sessions.csrfRequirement(session);

