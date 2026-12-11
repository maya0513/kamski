import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startDevServer, type DevServer } from "../src/dev/dev.ts";
import { devTestState } from "../src/dev/dev-test-state.ts";
import { copyFixture, until } from "./fixture-helpers.ts";

describe("dev server file changes", () => {
  let server: DevServer;
  let base = "";
  let app = "";
  beforeAll(async () => {
    app = await copyFixture("mini-nested");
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
      const state = devTestState(server),
        buildsBefore = state.builds;
      await writeSource(original.replace("nested home", "inflight one"));
      const building = await until(() => state.builds > buildsBefore, 30_000);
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
  it("keeps serving when source watching fails", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const state = devTestState(server),
        failuresBefore = state.watchFailures;
      await rm(join(app, "routes"), { force: true, recursive: true });
      await writeFile(join(app, "routes"), "not a directory\n");
      expect(await until(() => state.watchFailures > failuresBefore, 30_000)).toBe(true);
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(200);
    } finally {
      await server.close();
    }
  }, 60_000);
});
