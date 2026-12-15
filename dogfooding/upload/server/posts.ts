import { v } from "@kamski-js/validation";
import type { PhotoPost } from "./data.ts";
import type { AppCtx } from "../kamski.server.ts";
import type { ImageInfo } from "./image-info.ts";

export interface PhotoFile {
  name: string;
  size: number;
  type: string;
}

export interface NewPostFields {
  batchId: string | null;
  caption: string;
  contact: string;
  editionSize: number | null;
  featured: boolean;
  photographer: string;
  title: string;
}

export async function recordPost(
  ctx: Readonly<AppCtx>,
  fields: NewPostFields,
  photo: PhotoFile,
  info: ImageInfo,
  bytes: Uint8Array,
  submittedBy: string,
): Promise<PhotoPost> {
  const post: PhotoPost = {
    ...fields,
    height: info.height,
    id: `post-${ctx.counters.nextPostSeq}`,
    image: null,
    photoName: photo.name,
    photoSize: photo.size,
    photoType: photo.type,
    receivedAt: new Date().toISOString(),
    submittedBy,
    thumbnailHeight: info.thumbnailHeight,
    thumbnailWidth: info.thumbnailWidth,
    width: info.width,
  };
  ctx.counters.nextPostSeq += 1;
  await ctx.photos.put(`photos/${post.id}`, bytes, {
    contentType: photo.type,
    metadata: { format: info.format },
  });
  ctx.posts.push(post);
  return post;
}

export const postReceiptSchema = v.object({
  batchId: v.union([v.string(), v.null()]),
  editionSize: v.union([v.number(), v.null()]),
  featured: v.boolean(),
  height: v.number(),
  id: v.string(),
  photoName: v.string(),
  photoSize: v.number(),
  photoType: v.string(),
  receivedAt: v.string(),
  submittedBy: v.string(),
  thumbnailHeight: v.number(),
  thumbnailUrl: v.string(),
  thumbnailWidth: v.number(),
  title: v.string(),
  width: v.number(),
});

export function postReceipt(post: PhotoPost) {
  return {
    batchId: post.batchId,
    editionSize: post.editionSize,
    featured: post.featured,
    height: post.height,
    id: post.id,
    photoName: post.photoName,
    photoSize: post.photoSize,
    photoType: post.photoType,
    receivedAt: post.receivedAt,
    submittedBy: post.submittedBy,
    thumbnailHeight: post.thumbnailHeight,
    thumbnailUrl: `/api/thumbnail/${post.id}`,
    thumbnailWidth: post.thumbnailWidth,
    title: post.title,
    width: post.width,
  };
}
