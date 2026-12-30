import { v } from "@kamski-js/validation";
import {
  createDispatcher,
  defineEndpoint,
  defineRoute,
  multipart,
  type Endpoint,
} from "./index.ts";
import { createDispatchHelpers } from "../../../scripts/test-helpers/dispatch-helpers.ts";
import {
  claimIdempotency,
  prepareIdempotency,
  releaseIdempotency,
  settleIdempotency,
  type PrepareIdempotencyArgs,
} from "./endpoints/idempotency.ts";

export async function runWithIdempotency(
  args: PrepareIdempotencyArgs & { invoke(): Promise<Response> },
): Promise<Response> {
  const prepared = await prepareIdempotency(args);
  if (prepared.kind === "response") {
    return prepared.response;
  }
  const duplicate = await claimIdempotency(prepared);
  if (duplicate !== null) {
    return duplicate;
  }
  let response: Response;
  try {
    response = await args.invoke();
  } catch (error) {
    await releaseIdempotency(prepared);
    throw error;
  }
  await settleIdempotency(prepared, response);
  return response;
}

export const { caller, entryOf, entryWith } = createDispatchHelpers({
  createDispatcher,
  defineRoute,
});
export { okHandler } from "../../../scripts/test-helpers/dispatch-helpers.ts";

export const echoEndpoint = defineEndpoint(
  {
    auth: "public",
    input: { body: v.object({ text: v.string() }) },
    invalidates: [],
    method: "POST",
    output: v.object({ text: v.string() }),
    path: "/echo",
  },
  (input) => ({ text: input.body.text }),
);

const uploadBody = multipart(
  v.object({
    file: v.file({ maxSize: 100, types: ["text/plain"] }),
    title: v.string(),
  }),
);

export const uploadEndpoint = defineEndpoint(
  {
    auth: "public",
    input: { body: uploadBody },
    invalidates: [],
    method: "POST",
    output: v.object({
      content: v.string(),
      name: v.string(),
      size: v.number(),
      title: v.string(),
      type: v.string(),
    }),
    path: "/upload",
  },
  async (input) => ({
    content: await input.body.file.text(),
    name: input.body.file.name,
    size: input.body.file.size,
    title: input.body.title,
    type: input.body.file.type,
  }),
);

export const noBodyEndpoint = defineEndpoint(
  {
    auth: "public",
    invalidates: [],
    method: "POST",
    output: v.object({ ok: v.boolean() }),
    path: "/nobody",
  },
  () => ({ ok: true }),
);

export const okOutput = v.object({ ok: v.boolean() });

export function epWith(handler: () => unknown, extra: Record<string, unknown> = {}): Endpoint {
  return defineEndpoint(
    { auth: "public", method: "GET", output: okOutput, path: "/x", ...extra } as never,
    handler as never,
  );
}
