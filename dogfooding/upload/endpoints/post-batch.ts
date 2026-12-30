import { defineEndpoint, json, multipart } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { csrfRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";
import { readPhoto, type ImageInfo } from "../server/image-info.ts";
import { postReceipt, postReceiptSchema, recordPost } from "../server/posts.ts";

export const MAX_BATCH_FILES = 4;
export const MAX_BATCH_FILE_BYTES = 2_000_000;
export const MAX_BATCH_TOTAL_BYTES = 6_000_000;

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement] },
    errors: {
      400: v.union([
        v.object({
          error: v.literal("batch_too_large"),
          field: v.literal("photos"),
          maxTotalBytes: v.number(),
        }),
        v.object({
          error: v.literal("unreadable_image"),
          field: v.literal("photos"),
          photoName: v.string(),
        }),
      ]),
    },
    input: {
      body: multipart(
        v.object({
          contact: v.string({ pattern: /@/ }),
          photos: v.array(
            v.file({ maxSize: MAX_BATCH_FILE_BYTES, types: ["image/png", "image/jpeg"] }),
            { maxLength: MAX_BATCH_FILES, minLength: 1 },
          ),
          photographer: v.string({ minLength: 1 }),
          title: v.string({ minLength: 1 }),
        }),
      ),
    },
    invalidates: [],
    method: "POST",
    output: v.object({
      batchId: v.string(),
      count: v.number(),
      posts: v.array(postReceiptSchema),
      totalBytes: v.number(),
    }),
    path: "/api/posts/batch",
  },
  async (input, ctx: Readonly<AppCtx>, [session]) => {
    const photos = input.body.photos;
    const totalBytes = photos.reduce((total, photo) => total + photo.size, 0);
    if (totalBytes > MAX_BATCH_TOTAL_BYTES) {
      return json(400, {
        error: "batch_too_large",
        field: "photos",
        maxTotalBytes: MAX_BATCH_TOTAL_BYTES,
      });
    }
    const read: { bytes: Uint8Array; info: ImageInfo }[] = [];
    for (const photo of photos) {
      const entry = await readPhoto(photo);
      if (entry === null) {
        return json(400, { error: "unreadable_image", field: "photos", photoName: photo.name });
      }
      read.push(entry);
    }
    const batchId = `batch-${ctx.counters.nextBatchSeq}`;
    ctx.counters.nextBatchSeq += 1;
    const posts = await Promise.all(
      photos.map((photo, index) =>
        recordPost(
          ctx,
          {
            batchId,
            caption: "",
            contact: input.body.contact,
            editionSize: null,
            featured: false,
            photographer: input.body.photographer,
            title: `${input.body.title} ${index + 1} of ${photos.length}`,
          },
          photo,
          (read[index] as { info: ImageInfo }).info,
          (read[index] as { bytes: Uint8Array }).bytes,
          session.data.name,
        ),
      ),
    );
    return { batchId, count: posts.length, posts: posts.map(postReceipt), totalBytes };
  },
);
