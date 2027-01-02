import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");

const tlaBin = join(root, "node_modules", ".bin", "tla");
const RUN_TIMEOUT_MS = 300_000;
const TOTAL_BUDGET_MS = 900_000;

interface Variant {
  find: string;
  name: string;
  replace: string;
  violated: string;
}

interface ModelSpec {
  actions: string[];
  distinctStates: number;
  file: string;
  invariants: string[];
  properties: string[];
  variants: Variant[];
}

const MODELS: ModelSpec[] = [
  {
    actions: ["invalidate", "invalidateBatch", "storePage", "takeSnapshot"],
    distinctStates: 990,
    file: "packages/stores/src/page-cache.tla.ts",
    invariants: [
      "countsBelowScale",
      "epochBounded",
      "matchingSnapshotIsFresh",
      "presentEntryIsFresh",
      "trackedBounded",
    ],
    properties: ["generationsNeverDecrease"],
    variants: [
      {
        find: "withSnapshot &&\n    !tagGenerationsMatch(generation, { epochScale: EPOCH_SCALE, snapshot, tags: ENTRY_TAGS })",
        name: "broken-store-accepts-stale-snapshot",
        replace: "withSnapshot && false",
        violated: "presentEntryIsFresh",
      },
      {
        find: "bumpTagGenerations(generation, tags, {\n    epochScale: EPOCH_SCALE,",
        name: "broken-count-reaches-epoch-scale",
        replace: "bumpTagGenerations(generation, tags, {\n    epochScale: EPOCH_SCALE + 1,",
        violated: "countsBelowScale",
      },
      {
        find: "export const epochBounded = (): boolean => generation.epoch <= EPOCH_CAP;",
        name: "witness-epoch-rollover-reachable",
        replace: "export const epochBounded = (): boolean => generation.epoch === 0;",
        violated: "epochBounded",
      },
    ],
  },
  {
    actions: ["consume", "peek", "record", "reset", "tick"],
    distinctStates: 1170,
    file: "packages/stores/src/rate-limit.tla.ts",
    invariants: ["decisionMatchesCount", "expiriesSortedAndBounded"],
    properties: ["transitionsAreExact"],
    variants: [
      {
        find: "const transition = consumeRateLimitWindow(expiries, options());",
        name: "broken-consume-limit-plus-one",
        replace:
          "const transition = consumeRateLimitWindow(expiries, { ...options(), limit: LIMIT + 1 });",
        violated: "decisionMatchesCount",
      },
      {
        find: [
          "export const decisionMatchesCount = (): boolean =>",
          '  (lastKind !== "consume" && lastKind !== "peek") ||',
          "  (lastAllowed === lastCountBefore < LIMIT &&",
          "    lastRemaining ===",
          "      Math.max(LIMIT - (lastCountBefore + (lastKind === \"consume\" && lastAllowed ? 1 : 0)), 0));",
        ].join("\n"),
        name: "witness-consume-denial-reachable",
        replace:
          'export const decisionMatchesCount = (): boolean => lastKind !== "consume" || lastAllowed;',
        violated: "decisionMatchesCount",
      },
    ],
  },
  {
    actions: ["create", "destroy", "read", "rotate", "tick", "update"],
    distinctStates: 1406,
    file: "packages/auth/src/session.tla.ts",
    invariants: ["expiryWithinCap"],
    properties: ["transitionsAreExact"],
    variants: [
      {
        find: "remainingMs: remainingMs(),",
        name: "broken-read-ignores-lifetime-cap",
        replace: "remainingMs: undefined,",
        violated: "expiryWithinCap",
      },
      {
        find: [
          "export const expiryWithinCap = (): boolean =>",
          "  !present || (expiresAt > createdAt && expiresAt * 1000 <= createdAt * 1000 + MAX_LIFETIME_MS);",
        ].join("\n"),
        name: "witness-read-rejection-reachable",
        replace:
          'export const expiryWithinCap = (): boolean => lastKind !== "read" || lastReadReturned;',
        violated: "expiryWithinCap",
      },
    ],
  },
  {
    actions: ["enqueue", "run", "tick"],
    distinctStates: 2380,
    file: "packages/core/src/jobs.tla.ts",
    invariants: [
      "attemptsBounded",
      "deadLettersExhaustedAttempts",
      "noJobIsLost",
      "pendingBounded",
      "pendingIdempotencyKeysUnique",
    ],
    properties: ["eventuallyDrained"],
    variants: [
      {
        find: "pending = [...rest, transition.job];",
        name: "broken-retry-drops-job",
        replace: "pending = rest;",
        violated: "noJobIsLost",
      },
      {
        find: "export const noJobIsLost = (): boolean => enqueuedCount === pending.length + deadCount + doneCount;",
        name: "witness-dead-letter-reachable",
        replace: "export const noJobIsLost = (): boolean => deadCount === 0;",
        violated: "noJobIsLost",
      },
      {
        find: "pending.some((job) => job.runAt > now)",
        name: "broken-tick-stops-before-due",
        replace: "pending.some((job) => job.runAt > now + 1)",
        violated: "eventuallyDrained",
      },
    ],
  },
  {
    actions: ["probe", "setSchedule", "tick"],
    distinctStates: 368,
    file: "packages/core/src/cron.tla.ts",
    invariants: ["firesMatchDayRule", "nextIsEarliestMatch", "prevIsLatestMatch"],
    properties: ["clockNeverRewinds"],
    variants: [
      {
        find: "cronTriggerFires(expression, trigger, at)",
        name: "broken-split-triggers-double-fire",
        replace: "true",
        violated: "firesMatchDayRule",
      },
      {
        find: "nextCronTime(expression, at)",
        name: "broken-next-skips-an-occurrence",
        replace: "nextCronTime(expression, new Date(at.getTime() + 7 * DAY_MS))",
        violated: "nextIsEarliestMatch",
      },
      {
        find: "export const firesMatchDayRule = (): boolean => fires === -1 || fires === expectedFires;",
        name: "witness-trigger-firing-reachable",
        replace: "export const firesMatchDayRule = (): boolean => fires !== 1;",
        violated: "firesMatchDayRule",
      },
      {
        find: "prevAgoDays === -1 || (prevMatches && prevLatest && prevAgoDays >= 0 && prevAgoDays <= 31);",
        name: "witness-prev-is-today-reachable",
        replace: "prevAgoDays !== 0;",
        violated: "prevIsLatestMatch",
      },
    ],
  },
  {
    actions: ["addTarget"],
    distinctStates: 341,
    file: "packages/core/src/cache-tag.tla.ts",
    invariants: [
      "resolvedTagsAreUnique",
      "resolvedTagsBounded",
      "resolvedTagsMatchFirstOccurrences",
    ],
    properties: ["resolvedTagsNeverShrink"],
    variants: [
      {
        find: [
          "  resolved = resolveCacheTagTargets(",
          "    \"model invalidates\",",
          "    added.map((kind) => TARGETS[kind]),",
          "  );",
        ].join("\n"),
        name: "broken-resolved-without-dedupe",
        replace: "  resolved = added.map((kind) => EXPECTED[kind]);",
        violated: "resolvedTagsAreUnique",
      },
      {
        find: "user1: userTag.for({ id: 1 }),",
        name: "broken-placeholder-expansion",
        replace: "user1: userTag.for({ id: 2 }),",
        violated: "resolvedTagsMatchFirstOccurrences",
      },
      {
        find: [
          "export const resolvedTagsAreUnique = (): boolean =>",
          "  resolved.every((tag, index) => resolved.indexOf(tag) === index);",
        ].join("\n"),
        name: "witness-duplicate-absorbed",
        replace:
          "export const resolvedTagsAreUnique = (): boolean => resolved.length === added.length;",
        violated: "resolvedTagsAreUnique",
      },
      {
        find: [
          "export const resolvedTagsBounded = (): boolean =>",
          "  resolved.length <= MAX_ADDED && resolved.length <= added.length;",
        ].join("\n"),
        name: "witness-all-tags-resolved",
        replace: "export const resolvedTagsBounded = (): boolean => resolved.length < MAX_ADDED;",
        violated: "resolvedTagsBounded",
      },
    ],
  },
];

interface RunResult {
  exitCode: number | null;
  output: string;
  seconds: number;
  timedOut: boolean;
}

function runTla(file: string, frame: boolean): Promise<RunResult> {
  const started = Date.now();
  const args = [join(root, file), "-noGenerateSpecTE", ...(frame ? ["-frame"] : [])];
  return new Promise((resolve) => {
    const child = spawn(tlaBin, args, { cwd: root });
    let output = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, RUN_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on("close", (exitCode) => {
      clearTimeout(timer);
      resolve({ exitCode, output, seconds: (Date.now() - started) / 1000, timedOut });
    });
  });
}

function sorted(values: string[]): string[] {
  return [...values].toSorted();
}

function sameSet(left: string[], right: string[]): boolean {
  return JSON.stringify(sorted(left)) === JSON.stringify(sorted(right));
}

function frameSection(output: string, header: string, terminators: string[]): string[] {
  const lines = output.split("\n");
  const start = lines.findIndex((line) => line.trim() === header);
  if (start === -1) {
    return [];
  }
  const names: string[] = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = (lines[index] as string).trim();
    if (terminators.includes(line) || line.startsWith("TLC2 Version")) {
      break;
    }
    if (line !== "") {
      names.push(line);
    }
  }
  return names;
}

function frameActions(output: string): string[] {
  const nextLine = output.split("\n").findIndex((line) => line.startsWith("Next =="));
  if (nextLine === -1) {
    return [];
  }
  const actions: string[] = [];
  const lines = output.split("\n");
  for (let index = nextLine; index < lines.length; index += 1) {
    const line = (lines[index] as string).trim();
    if (line.startsWith("Spec ==")) {
      break;
    }
    const match = /(?:Next ==|\\\/)\s+(?:\\E\s+\w+\s+\\in\s+(?:\([^)]*\)|\w+)\s*:\s*)?(\w+)/u.exec(line);
    if (match?.[1] !== undefined) {
      actions.push(match[1]);
    }
  }
  return actions;
}

function exportNames(source: string): string[] {
  return [...source.matchAll(/^export const (\w+)/gmu)].map((match) => match[1] as string);
}

interface TaskResult {
  failures: string[];
  label: string;
  output: string;
  seconds: number;
  summary: string;
}

async function checkModel(spec: ModelSpec): Promise<TaskResult> {
  const failures: string[] = [];
  const source = readFileSync(join(root, spec.file), "utf8");
  const declared = [...spec.actions, ...spec.invariants, ...spec.properties];
  if (!sameSet(exportNames(source), declared)) {
    failures.push(
      `exports ${sorted(exportNames(source)).join(", ")} do not match the manifest ${sorted(declared).join(", ")}`,
    );
  }
  const result = await runTla(spec.file, true);
  if (result.timedOut) {
    failures.push(`timed out after ${RUN_TIMEOUT_MS / 1000}s`);
  }
  if (result.exitCode !== 0) {
    failures.push(`exit code ${result.exitCode}`);
  }
  if (!result.output.includes("Model checking completed. No error has been found.")) {
    failures.push("no completion line in the output");
  }
  if (result.output.includes("tla-ts calls no")) {
    failures.push("tla-ts skipped an export");
  }
  const checked = /tla-ts checks (\d+) of the (\d+) functions/u.exec(result.output);
  if (checked !== null) {
    failures.push(`tla-ts checked ${checked[1]} of ${checked[2]} exported functions`);
  }
  const actions = frameActions(result.output);
  if (!sameSet(actions, spec.actions)) {
    failures.push(`frame actions ${sorted(actions).join(", ")} != ${sorted(spec.actions).join(", ")}`);
  }
  const invariants = frameSection(result.output, "INVARIANTS", ["PROPERTIES"]);
  if (!sameSet(invariants, spec.invariants)) {
    failures.push(
      `frame invariants ${sorted(invariants).join(", ")} != ${sorted(spec.invariants).join(", ")}`,
    );
  }
  const properties = frameSection(result.output, "PROPERTIES", []);
  if (!sameSet(properties, spec.properties)) {
    failures.push(
      `frame properties ${sorted(properties).join(", ")} != ${sorted(spec.properties).join(", ")}`,
    );
  }
  const states = /(\d+) states generated, (\d+) distinct states found/u.exec(result.output);
  const generated = states === null ? -1 : Number(states[1]);
  const distinct = states === null ? -1 : Number(states[2]);
  if (distinct !== spec.distinctStates) {
    failures.push(`distinct states ${distinct} != expected ${spec.distinctStates}`);
  }
  return {
    failures,
    label: spec.file,
    output: result.output,
    seconds: result.seconds,
    summary: `${spec.file}: ${distinct} distinct states, ${generated} generated, ${declared.length} exports checked, ${result.seconds.toFixed(1)}s`,
  };
}

async function checkVariant(spec: ModelSpec, variant: Variant): Promise<TaskResult> {
  const failures: string[] = [];
  const source = readFileSync(join(root, spec.file), "utf8");
  const occurrences = source.split(variant.find).length - 1;
  if (occurrences !== 1) {
    return {
      failures: [`variant anchor occurs ${occurrences} times, expected once`],
      label: `${spec.file} ${variant.name}`,
      output: "",
      seconds: 0,
      summary: `${spec.file} ${variant.name}: anchor missing`,
    };
  }
  const variantFile = spec.file.replace(/[^/]+\.tla\.ts$/u, `.check-${variant.name}.tla.ts`);
  writeFileSync(join(root, variantFile), source.replace(variant.find, variant.replace));
  try {
    const result = await runTla(variantFile, false);
    if (result.timedOut) {
      failures.push(`timed out after ${RUN_TIMEOUT_MS / 1000}s`);
    }
    if (result.exitCode === 0) {
      failures.push("exit code 0, expected a violation");
    }
    if (
      !result.output.includes(`Invariant ${variant.violated} is violated`) &&
      !result.output.includes(`Property ${variant.violated} is violated`) &&
      !result.output.includes(`Temporal property ${variant.violated} was violated`)
    ) {
      failures.push(`no violation of ${variant.violated} in the output`);
    }
    if (
      !result.output.includes("The behavior up to this point is:") &&
      !result.output.includes("constitutes a counter-example:")
    ) {
      failures.push("no counterexample trace in the output");
    }
    return {
      failures,
      label: `${spec.file} ${variant.name}`,
      output: result.output,
      seconds: result.seconds,
      summary: `${spec.file} ${variant.name}: ${variant.violated} violated as expected, ${result.seconds.toFixed(1)}s`,
    };
  } finally {
    rmSync(join(root, variantFile), { force: true });
  }
}

async function runAll(tasks: (() => Promise<TaskResult>)[]): Promise<TaskResult[]> {
  const requested = Number(process.env.KAMSKI_MODEL_JOBS ?? "");
  const concurrency =
    Number.isInteger(requested) && requested > 0
      ? requested
      : Math.min(4, availableParallelism());
  const results: TaskResult[] = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
    while (next < tasks.length) {
      const task = tasks[next] as () => Promise<TaskResult>;
      next += 1;
      results.push(await task());
    }
  });
  await Promise.all(workers);
  return results;
}

if (!existsSync(tlaBin)) {
  console.error("tla is not installed; run pnpm install first");
  process.exit(1);
}

const started = Date.now();
const filter = process.argv[2];
const tasks: (() => Promise<TaskResult>)[] = [];
for (const spec of MODELS.filter((model) => filter === undefined || model.file.includes(filter))) {
  tasks.push(() => checkModel(spec));
  for (const variant of spec.variants) {
    tasks.push(() => checkVariant(spec, variant));
  }
}
const results = await runAll(tasks);
const failures = results.filter((result) => result.failures.length > 0);
for (const result of results.toSorted((left, right) => left.label.localeCompare(right.label))) {
  console.log(result.summary);
}
const totalSeconds = (Date.now() - started) / 1000;
console.log(`model checking total: ${totalSeconds.toFixed(1)}s`);
if (Date.now() - started > TOTAL_BUDGET_MS) {
  failures.push({
    failures: [`total ${totalSeconds.toFixed(1)}s exceeds the ${TOTAL_BUDGET_MS / 1000}s budget`],
    label: "budget",
    output: "",
    seconds: totalSeconds,
    summary: "",
  });
}
for (const failure of failures) {
  console.error(`\n${failure.label}: ${failure.failures.join("; ")}`);
  if (failure.output !== "") {
    console.error(failure.output.split("\n").slice(-40).join("\n"));
  }
}
process.exit(failures.length === 0 ? 0 : 1);
