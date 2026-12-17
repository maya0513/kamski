import { readFileSync } from "node:fs";
import autocannon from "autocannon";
import {
  assertBuilt,
  measurementHeader,
  round,
  startApp,
  waitForApp,
  type RunningApp,
} from "./shared.ts";

const PORT = 8941;
const CONNECTIONS = 20;
const WARM_UP_SECONDS = 2;
const MEASURE_SECONDS = 8;

interface Target {
  label: string;
  path: string;
}

const TARGETS: Record<"api" | "status", Target> = {
  api: { label: "GET /api/halls (JSON endpoint)", path: "/api/halls" },
  status: {
    label: "GET /status (server page, page-cache hit after warm-up)",
    path: "/status",
  },
};

async function runAutocannon(url: string, duration: number): Promise<autocannon.Result> {
  return autocannon({ connections: CONNECTIONS, duration, url });
}

async function measureColdStart(): Promise<void> {
  const samples: number[] = [];
  for (let i = 0; i < 3; i += 1) {
    const started = performance.now();
    const app = startApp("halls", "start", PORT);
    try {
      await waitForApp(app, `${app.origin}/api/halls`, 30_000);
      samples.push(performance.now() - started);
    } finally {
      await app.stop();
    }
  }
  console.log(
    `halls cold start, spawn to first /api/halls response: ` +
      `samples ${samples.map((v) => round(v, 1)).join(", ")} ms`,
  );
}

function rssMegabytes(app: RunningApp): string {
  const pid = app.child.pid;
  if (pid === undefined) {
    return "unknown";
  }
  try {
    const status = readFileSync(`/proc/${pid}/status`, "utf8");
    const match = /^VmRSS:\s*(?<kb>\d+)\s*kB$/mu.exec(status);
    return match?.groups?.kb === undefined
      ? "unknown"
      : `${round(Number(match.groups.kb) / 1024, 1)} MB`;
  } catch {
    return "unknown on this platform";
  }
}

console.log(measurementHeader("autocannon against the halls app served by kamski start"));
console.log(
  `conditions: ${CONNECTIONS} connections, ${WARM_UP_SECONDS} s warm-up run discarded before ` +
    `each ${MEASURE_SECONDS} s measured run, ABBA order across the two targets`,
);
console.log(
  "prerequisite: packages built and the halls app built (kamski build in dogfooding/halls)",
);
assertBuilt("halls");
await measureColdStart();
const app = startApp("halls", "start", PORT);
try {
  await waitForApp(app, `${app.origin}/api/halls`, 30_000);
  for (const key of ["status", "api", "api", "status"] as const) {
    const target = TARGETS[key];
    const url = `${app.origin}${target.path}`;
    await runAutocannon(url, WARM_UP_SECONDS);
    const result = await runAutocannon(url, MEASURE_SECONDS);
    console.log(
      `${target.label}: ${round(result.requests.average, 0)} requests/s, ` +
        `latency average ${round(result.latency.average, 2)} ms, ` +
        `errors ${result.errors}, non-2xx ${result.non2xx}`,
    );
  }
  console.log(`server RSS after the measurement rounds: ${rssMegabytes(app)}`);
} finally {
  await app.stop();
}
