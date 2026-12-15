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
  names: readonly string[] | undefined,
  taken: ReadonlySet<string>,
): Set<string> {
  if (names !== undefined && !Array.isArray(names)) {
    throw new Error(`kamski config: cloudflare.${label} must be an array`);
  }
  const seen = new Set<string>();
  for (const name of names ?? []) {
    if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) {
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
  }
  return seen;
}

export function validateCloudflare(value: unknown): NonNullable<KamskiConfig["cloudflare"]> {
  assertConfigRecord("cloudflare", value);
  const cloudflare = { ...value } as NonNullable<KamskiConfig["cloudflare"]>;
  assertConfigKnownKeys("cloudflare.", cloudflare, CLOUDFLARE_KEYS);
  const kvNames = validateBindingNames("kvBindings", cloudflare.kvBindings, new Set()),
    d1Names = validateBindingNames("d1Bindings", cloudflare.d1Bindings, kvNames),
    r2Names = validateBindingNames(
      "r2Bindings",
      cloudflare.r2Bindings,
      new Set([...kvNames, ...d1Names]),
    );
  validateBindingNames(
    "queueBindings",
    cloudflare.queueBindings,
    new Set([...kvNames, ...d1Names, ...r2Names]),
  );
  if (cloudflare.crons !== undefined) {
    if (!Array.isArray(cloudflare.crons)) {
      throw new TypeError("kamski config: cloudflare.crons must be an array");
    }
    cloudflare.crons = cloudflare.crons.map((cron) => {
      try {
        return assertCronExpression(cron);
      } catch (error) {
        throw new Error(
          `kamski config: cloudflare.crons entry is invalid: ${errorMessage(error)}`,
          {
            cause: error,
          },
        );
      }
    });
    if (new Set(cloudflare.crons).size !== cloudflare.crons.length) {
      throw new Error("kamski config: cloudflare.crons contains a duplicate");
    }
  }
  return cloudflare;
}
