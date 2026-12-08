import { endpoint, multipart, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";

export default endpoint(
  {
    auth: "public",
    input: {
      body: multipart(
        v.object({
          contact: v.string({ pattern: /@/ }),
          fossilName: v.string({ minLength: 1 }),
          note: v.optional(v.string()),
          photo: v.file({ maxSize: 200_000, types: ["image/png", "image/jpeg"] }),
          submitter: v.string({ minLength: 1 }),
        }),
      ),
    },
    method: "POST",
    output: v.object({
      id: v.string(),
      photoName: v.string(),
      photoSize: v.number(),
      receivedAt: v.string(),
    }),
    path: "/api/appraisals",
  },
  (input, ctx: AppCtx) => {
    const appraisal = {
      contact: input.body.contact,
      fossilName: input.body.fossilName,
      id: `appraisal-${ctx.nextAppraisalSeq}`,
      note: input.body.note ?? "",
      photoName: input.body.photo.name,
      photoSize: input.body.photo.size,
      photoType: input.body.photo.type,
      receivedAt: new Date().toISOString(),
      submitter: input.body.submitter,
    };
    ctx.nextAppraisalSeq += 1;
    ctx.appraisals.push(appraisal);
    return {
      id: appraisal.id,
      photoName: appraisal.photoName,
      photoSize: appraisal.photoSize,
      receivedAt: appraisal.receivedAt,
    };
  },
);
