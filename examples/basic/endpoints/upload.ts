import { endpoint, multipart, v } from "@kamski-js/backend";

export default endpoint(
  {
    auth: "public",
    input: {
      body: multipart(
        v.object({
          file: v.file({ maxSize: 1024, types: ["text/plain"] }),
          note: v.optional(v.string()),
        }),
      ),
    },
    method: "POST",
    output: v.object({ name: v.string(), size: v.number(), type: v.string() }),
    path: "/api/upload",
  },
  (input) => ({
    name: input.body.file.name,
    size: input.body.file.size,
    type: input.body.file.type,
  }),
);
