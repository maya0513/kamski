import { assertConfigKnownKeys, assertConfigRecord, type KamskiConfig } from "./config.ts";

const CLOUDFLARE_KEYS = new Set(["kvBindings", "d1Bindings", "r2Bindings", "queueBindings"]);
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

export function validateCloudflare(value: unknown): NonNullable<KamskiConfig["cloudflare"]> {
  assertConfigRecord("cloudflare", value);
  if ("crons" in value) {
    throw new Error(
      'kamski config: cloudflare.crons is no longer declared in kamski.config.ts: declare each schedule once in defineJobs({ schedules: [{ cron, job, payload, timeZone: "UTC" }] }) and the build generates the Cloudflare cron triggers from those schedules',
    );
  }
  assertConfigKnownKeys("cloudflare.", value, CLOUDFLARE_KEYS);
  const kv = validateBindingNames("kvBindings", value.kvBindings, new Set()),
    d1 = validateBindingNames("d1Bindings", value.d1Bindings, kv.seen),
    r2 = validateBindingNames("r2Bindings", value.r2Bindings, new Set([...kv.seen, ...d1.seen])),
    queue = validateBindingNames(
      "queueBindings",
      value.queueBindings,
      new Set([...kv.seen, ...d1.seen, ...r2.seen]),
    );
  return {
    ...(d1.values === undefined ? {} : { d1Bindings: d1.values }),
    ...(kv.values === undefined ? {} : { kvBindings: kv.values }),
    ...(queue.values === undefined ? {} : { queueBindings: queue.values }),
    ...(r2.values === undefined ? {} : { r2Bindings: r2.values }),
  };
}
