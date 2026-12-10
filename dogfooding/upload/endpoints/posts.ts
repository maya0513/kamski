import { endpoint, multipart, v } from "@kamski-js/backend";
import { csrfRequirement, sessionRequirement } from "../auth.ts";
import type { AppCtx } from "../kamski.server.ts";

export default endpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement] },
    input: {
      body: multipart(
        v.object({
          caption: v.optional(v.string()),
          contact: v.string({ pattern: /@/ }),
          editionSize: v.optional(v.coerce.number({ int: true, max: 1000, min: 1 })),
          featured: v.optional(v.coerce.boolean()),
          photo: v.file({ maxSize: 200_000, types: ["image/png", "image/jpeg"] }),
          photographer: v.string({ minLength: 1 }),
          title: v.string({ minLength: 1 }),
        }),
      ),
    },
    method: "POST",
    output: v.object({
      editionSize: v.union([v.number(), v.null()]),
      featured: v.boolean(),
      id: v.string(),
      photoName: v.string(),
      photoSize: v.number(),
      photoType: v.string(),
      receivedAt: v.string(),
      submittedBy: v.string(),
      title: v.string(),
    }),
    path: "/api/posts",
  },
  (input, ctx: Readonly<AppCtx>, [session]) => {
    const post = {
      caption: input.body.caption ?? "",
      contact: input.body.contact,
      editionSize: input.body.editionSize ?? null,
      featured: input.body.featured ?? false,
      id: `post-${ctx.counters.nextPostSeq}`,
      image: null,
      photoName: input.body.photo.name,
      photoSize: input.body.photo.size,
      photoType: input.body.photo.type,
      photographer: input.body.photographer,
      receivedAt: new Date().toISOString(),
      submittedBy: session.data.name,
      title: input.body.title,
    };
    ctx.counters.nextPostSeq += 1;
    ctx.posts.push(post);
    return post;
  },
);
