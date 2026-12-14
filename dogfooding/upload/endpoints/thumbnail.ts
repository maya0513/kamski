import { defineEndpoint, raw, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";
import { thumbnailSvg } from "../lib/image-info.server.ts";
import { makeThumbnail } from "../lib/thumbnails.server.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: {
      404: raw("image/svg+xml; charset=utf-8"),
    },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: raw(["image/jpeg", "image/svg+xml; charset=utf-8"]),
    path: "/api/thumbnail/[id]",
    responseHeaders: {
      "cache-control": { description: "Thumbnail caching policy.", required: true },
    },
  },
  async (input, ctx: Readonly<AppCtx>) => {
    const post = ctx.posts.find((entry) => entry.id === input.params.id);
    if (post === undefined) {
      return new Response(
        '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><text x="12" y="28" font-family="sans-serif">No such photo</text></svg>\n',
        { headers: { "content-type": "image/svg+xml; charset=utf-8" }, status: 404 },
      );
    }
    const photo = ctx.photoBytes.get(post.id);
    if (photo !== undefined) {
      const thumbnail = await makeThumbnail(photo.bytes, photo.format, post.thumbnailWidth);
      if (thumbnail !== null) {
        return new Response(thumbnail as BodyInit, {
          headers: {
            "cache-control": "public, max-age=60",
            "content-type": "image/jpeg",
          },
        });
      }
    }
    return new Response(thumbnailSvg(post), {
      headers: {
        "cache-control": "public, max-age=60",
        "content-type": "image/svg+xml; charset=utf-8",
      },
    });
  },
);
