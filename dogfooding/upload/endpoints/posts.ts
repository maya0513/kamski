import { defineEndpoint, json, multipart } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { csrfRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";
import { readPhoto } from "../server/image-info.ts";
import { postReceipt, postReceiptSchema, recordPost } from "../server/posts.ts";

export const MAX_PHOTO_BYTES = 4_000_000;

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement] },
    errors: {
      400: v.object({ error: v.literal("unreadable_image"), field: v.literal("photo") }),
    },
    input: {
      body: multipart(
        v.object({
          caption: v.optional(v.string()),
          contact: v.string({ pattern: /@/ }),
          editionSize: v.optional(v.coerce.number({ int: true, max: 1000, min: 1 })),
          featured: v.optional(v.coerce.boolean()),
          photo: v.file({ maxSize: MAX_PHOTO_BYTES, types: ["image/png", "image/jpeg"] }),
          photographer: v.string({ minLength: 1 }),
          title: v.string({ minLength: 1 }),
        }),
      ),
    },
    invalidates: [],
    method: "POST",
    output: postReceiptSchema,
    path: "/api/posts",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const photo = await readPhoto(input.body.photo);
    if (photo === null) {
      return json(400, { error: "unreadable_image", field: "photo" });
    }
    const post = await recordPost(
      ctx,
      {
        batchId: null,
        caption: input.body.caption ?? "",
        contact: input.body.contact,
        editionSize: input.body.editionSize ?? null,
        featured: input.body.featured ?? false,
        photographer: input.body.photographer,
        title: input.body.title,
      },
      input.body.photo,
      photo.info,
      photo.bytes,
      session.data.name,
    );
    return postReceipt(post);
  },
);
