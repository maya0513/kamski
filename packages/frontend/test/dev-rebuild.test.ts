import { cp, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startDevServer, type DevServer } from "../src/dev/dev.ts";
import { devTestState } from "../src/dev/dev-test-state.ts";

const here = import.meta.dirname;
const miniNested = join(here, "fixtures", "mini-nested");

async function copyFixture(src: string): Promise<string> {
  const dir = await mkdtemp(join(here, ".tmp-"));
  const app = join(dir, "app");
  await cp(src, app, { recursive: true });
  return app;
}

async function until(check: () => boolean | Promise<boolean>, timeoutMs: number): Promise<boolean> {
  if (await check()) {
    return true;
  }
  if (timeoutMs <= 0) {
    return false;
  }
  await new Promise((resolvePromise) => {
    setTimeout(resolvePromise, 250);
  });
  return until(check, timeoutMs - 250);
}

describe("dev server file changes", () => {
  let server: DevServer;
  let base = "";
  let app = "";
  beforeAll(async () => {
    app = await copyFixture(miniNested);
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves added routes and drops removed ones", async () => {
    const addedFile = join(app, "routes", "added.tsx");
    await writeFile(addedFile, "export default function Added() { return <p>added page</p>; }\n");
    const served = await until(async () => {
      const res = await fetch(`${base}/added`);
      return res.status === 200 && (await res.text()).includes("added page");
    }, 30_000);
    expect(served).toBe(true);
    await rm(addedFile);
    const dropped = await until(async () => {
      const res = await fetch(`${base}/added`);
      return res.status === 404;
    }, 30_000);
    expect(dropped).toBe(true);
  }, 90_000);

  it("applies edits made while a rebuild is running", async () => {
    const indexFile = join(app, "routes", "index.tsx");
    const original = await readFile(indexFile, "utf8");
    const writeSource = async (content: string): Promise<void> => {
      const tmp = join(app, "index.write-tmp");
      await writeFile(tmp, content);
      await rename(tmp, indexFile);
    };
    try {
      const entryFile = join(app, ".kamski", "entry-server.tsx");
      const initialEntry = await stat(entryFile);
      await writeSource(original.replace("nested home", "inflight one"));
      const building = await until(async () => {
        const current = await stat(entryFile);
        return current.mtimeMs !== initialEntry.mtimeMs;
      }, 30_000);
      expect(building).toBe(true);
      await writeSource(original.replace("nested home", "inflight two"));
      const applied = await until(async () => {
        const res = await fetch(`${base}/`);
        return (await res.text()).includes("inflight two");
      }, 30_000);
      expect(applied).toBe(true);
    } finally {
      await writeFile(indexFile, original);
    }
  }, 90_000);
});

describe("dev server rebuild queueing", () => {
  it("keeps serving when source polling fails", async () => {
    const app = await copyFixture(miniNested);
    const server = await startDevServer(app, { port: 0 });
    try {
      const state = devTestState(server),
        failuresBefore = state.pollFailures;
      await rm(join(app, "routes"), { force: true, recursive: true });
      await writeFile(join(app, "routes"), "not a directory\n");
      expect(await until(() => state.pollFailures >= failuresBefore + 2, 30_000)).toBe(true);
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(200);
    } finally {
      await server.close();
    }
  }, 60_000);
});
