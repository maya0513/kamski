import { assertCronExpression } from "@kamski-js/core";
import { errorMessage } from "@kamski-js/core/internal";
import { assertConfigKnownKeys, assertConfigRecord, type KamskiConfig } from "./config.ts";

const CLOUDFLARE_KEYS = new Set([
  "kvBindings",
  "d1Bindings",
  "r2Bindings",
  "queueBindings",
  "crons",
]);
const RESERVED_BINDING_NAMES = new Set(["ASSETS", "__proto__", "constructor", "prototype"]);

function validateBindingNames(
  label: "kvBindings" | "d1Bindings" | "r2Bindings" | "queueBindings",
  names: unknown,
  taken: ReadonlySet<string>,
): { seen: Set<string>; values: string[] | undefined } {
  if (names !== undefined && !Array.isArray(names)) {
    throw new TypeError(`kamski config: cloudflare.${label} must be an array`);
  }
  const seen = new Set<string>(),
    values: string[] = [];
  for (const name of names ?? []) {
    if (typeof name !== "string") {
      throw new TypeError(
        `kamski config: cloudflare.${label} entries must be binding names (letters, digits, and underscores, not starting with a digit): ${String(name)}`,
      );
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) {
      throw new Error(
        `kamski config: cloudflare.${label} entries must be binding names (letters, digits, and underscores, not starting with a digit): ${name}`,
      );
    }
    if (RESERVED_BINDING_NAMES.has(name)) {
      throw new Error(
        `kamski config: cloudflare.${label} must not contain ${name}: ASSETS is reserved for static assets, and __proto__, constructor, and prototype are reserved names`,
      );
    }
    if (seen.has(name)) {
      throw new Error(`kamski config: cloudflare.${label} contains a duplicate: ${name}`);
    }
    if (taken.has(name)) {
      throw new Error(
        `kamski config: cloudflare.${label} contains a name also declared in another cloudflare binding list: ${name}`,
      );
    }
    seen.add(name);
    values.push(name);
  }
  return { seen, values: names === undefined ? undefined : values };
}

function validateCrons(value: unknown): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new TypeError("kamski config: cloudflare.crons must be an array");
  }
  const crons = value.map((cron) => {
    try {
      if (typeof cron !== "string") {
        throw new TypeError("cron expression must be a string");
      }
      return assertCronExpression(cron);
    } catch (error) {
      const message = `kamski config: cloudflare.crons entry is invalid: ${errorMessage(error)}`;
      if (error instanceof TypeError) {
        throw new TypeError(message, { cause: error });
      }
      throw new Error(message, { cause: error });
    }
  });
  if (new Set(crons).size !== crons.length) {
    throw new Error("kamski config: cloudflare.crons contains a duplicate");
  }
  return crons;
}

export function validateCloudflare(value: unknown): NonNullable<KamskiConfig["cloudflare"]> {
  assertConfigRecord("cloudflare", value);
  assertConfigKnownKeys("cloudflare.", value, CLOUDFLARE_KEYS);
  const kv = validateBindingNames("kvBindings", value.kvBindings, new Set()),
    d1 = validateBindingNames("d1Bindings", value.d1Bindings, kv.seen),
    r2 = validateBindingNames("r2Bindings", value.r2Bindings, new Set([...kv.seen, ...d1.seen])),
    queue = validateBindingNames(
      "queueBindings",
      value.queueBindings,
      new Set([...kv.seen, ...d1.seen, ...r2.seen]),
    ),
    crons = validateCrons(value.crons);
  return {
    ...(crons === undefined ? {} : { crons }),
    ...(d1.values === undefined ? {} : { d1Bindings: d1.values }),
    ...(kv.values === undefined ? {} : { kvBindings: kv.values }),
    ...(queue.values === undefined ? {} : { queueBindings: queue.values }),
    ...(r2.values === undefined ? {} : { r2Bindings: r2.values }),
  };
}
