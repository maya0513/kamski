import { defineEndpoint } from "../../../index.ts";
import { v } from "@kamski-js/validation";

const body = v.object({
  message: v.string({ minLength: 1 }),
  repeat: v.optional(v.number({ int: true, min: 1, max: 5 })),
});
const output = v.object({
  length: v.number({ int: true, min: 0 }),
  message: v.string(),
});

export default defineEndpoint(
  { auth: "public", input: { body }, method: "POST", invalidates: [], output, path: "/echo" },
  async (input): Promise<{ length: number; message: string }> => {
    const message = input.body.message.repeat(input.body.repeat ?? 1);
    return { length: message.length, message };
  },
);
