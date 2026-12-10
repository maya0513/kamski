import { cp, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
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

describe("dev server edge cases", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    const app = await copyFixture(miniNested);
    await writeFile(join(app, "public", "data.bin"), new Uint8Array([0, 1, 2]));
    await writeFile(
      join(app, "routes", "boom.tsx"),
      'export default function Boom() { throw new Error("boom"); }\n',
    );
    await writeFile(
      join(app, "routes", "boomstr.tsx"),
      'export default function BoomStr() { throw "boom string"; }\n',
    );
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves public files with unknown extensions as octet streams", async () => {
    const res = await fetch(`${base}/data.bin`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
  });

  it("answers 500 with the error message when a page throws", async () => {
    const res = await fetch(`${base}/boom`);
    expect(res.status).toBe(500);
    expect(await res.text()).toContain("boom");
  });

  it("answers 500 with the thrown value when a page throws a non-error", async () => {
    const res = await fetch(`${base}/boomstr`);
    expect(res.status).toBe(500);
    expect(await res.text()).toBe("boom string");
  });
});

describe("dev server without config or a 404 page", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    const app = await copyFixture(miniNested);
    await rm(join(app, "kamski.config.ts"));
    await rm(join(app, "routes", "_404.tsx"));
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("renders with the default config", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>kamski app</title>");
    expect(html).toContain("nested home");
  });

  it("answers a plain 404 for unknown paths", async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });
});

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

describe("dev server broken inputs", () => {
  it("reports a non-error thrown while loading islands as the build error", async () => {
    const app = await copyFixture(miniNested);
    await writeFile(
      join(app, "islands", "Explode.ts"),
      'import { h } from "preact";\n' +
        'import { defineIsland } from "@kamski-js/frontend";\n' +
        'function Explode() { return h("span", null, "x"); }\n' +
        'export default defineIsland(Explode, { trigger: "load" });\n' +
        'throw "island boom";\n',
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("island boom");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("reports duplicate island names as the build error", async () => {
    const app = await copyFixture(miniNested);
    await mkdir(join(app, "islands", "sub"), { recursive: true });
    await writeFile(
      join(app, "islands", "sub", "Frame.tsx"),
      await readFile(join(app, "islands", "Frame.tsx"), "utf8"),
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain('duplicate island name "Frame"');
    } finally {
      await server.close();
    }
  }, 60_000);

  it("reports island files without a default export as the build error", async () => {
    const app = await copyFixture(miniNested);
    await writeFile(
      join(app, "islands", "format.ts"),
      "export function formatLabel(value: string): string {\n  return value.toUpperCase();\n}\n",
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain('island file "format.ts" has no default export');
    } finally {
      await server.close();
    }
  }, 60_000);

  it("answers 500 with a JSON internal_error when an endpoint handler throws", async () => {
    const app = await copyFixture(miniNested);
    await mkdir(join(app, "endpoints"), { recursive: true });
    await writeFile(
      join(app, "endpoints", "boom.ts"),
      'import { endpoint, v } from "@kamski-js/backend";\n' +
        "export default endpoint(\n" +
        '  { auth: "public", method: "GET", output: v.object({ ok: v.boolean() }), path: "/api/boom" },\n' +
        '  () => { throw new Error("endpoint boom"); },\n' +
        ");\n",
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/boom`);
      expect(res.status).toBe(500);
      await expect(res.json()).resolves.toEqual({ error: "internal_error" });
    } finally {
      await server.close();
    }
  }, 60_000);

  it("starts with a broken config as the build error and recovers when fixed", async () => {
    const app = await copyFixture(miniNested);
    const configFile = join(app, "kamski.config.ts");
    await writeFile(configFile, 'throw new Error("dev config boom");\n');
    const server = await startDevServer(app, { port: 0 });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      const res = await fetch(`${base}/`);
      expect(res.status).toBe(500);
      expect(await res.text()).toContain("build failed");
      await writeFile(
        configFile,
        'import { defineConfig } from "../../../src/config.ts";\n\n' +
          'export default defineConfig({ title: "recovered" });\n',
      );
      const recovered = await until(async () => {
        const next = await fetch(`${base}/`);
        return next.status === 200 && (await next.text()).includes("<title>recovered</title>");
      }, 30_000);
      expect(recovered).toBe(true);
    } finally {
      await server.close();
    }
  }, 90_000);
});

describe("dev server lifecycle", () => {
  it("listens on port 5173 by default", async () => {
    const server = await startDevServer(await copyFixture(miniNested));
    try {
      expect(server.port).toBe(5173);
    } finally {
      await server.close();
    }
  }, 60_000);

  it("rejects when the port is already in use", async () => {
    const first = await startDevServer(await copyFixture(miniNested), { port: 0 });
    try {
      const second = startDevServer(await copyFixture(miniNested), { port: first.port });
      const outcome = await Promise.race([
        second.then(
          () => "resolved",
          (error: unknown) => error,
        ),
        new Promise<string>((resolvePromise) => {
          setTimeout(() => {
            resolvePromise("pending");
          }, 10_000);
        }),
      ]);
      expect(outcome).toBeInstanceOf(Error);
      await second.catch(() => {});
    } finally {
      await first.close();
    }
  }, 60_000);

  it("restarts on the same app directory", async () => {
    const app = await copyFixture(miniNested);
    const first = await startDevServer(app, { port: 0 });
    await first.close();
    const second = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${second.port}/`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("nested home");
    } finally {
      await second.close();
    }
  }, 60_000);

  it("ends reload streams when the server closes", async () => {
    const server = await startDevServer(await copyFixture(miniNested), { port: 0 });
    const controller = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/__kamski/reload`, {
        signal: controller.signal,
      });
      if (res.body === null) {
        throw new Error("reload response has no body");
      }
      const reader = res.body.getReader();
      const first = await reader.read();
      expect(new TextDecoder().decode(first.value)).toContain(": connected");
      await server.close();
      const ended = await Promise.race([
        reader.read().then((chunk) => chunk.done),
        new Promise<boolean>((resolvePromise) => {
          setTimeout(() => {
            resolvePromise(false);
          }, 5000);
        }),
      ]);
      expect(ended).toBe(true);
    } finally {
      controller.abort();
      await server.close().catch(() => {});
    }
  }, 60_000);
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

describe("dev server with an ssr 404 page", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    const app = await copyFixture(miniNested);
    await writeFile(
      join(app, "routes", "_404.tsx"),
      'export const mode = "ssr";\n' +
        "export default function NotFound() { return <h1>never rendered</h1>; }\n",
    );
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("reports the declaration as a build error instead of serving pages", async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(500);
    expect(await res.text()).toContain('must not declare mode "ssr"');
  });
});

describe("dev server with a 404 page whose load reports notFound", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    const app = await copyFixture(miniNested);
    await writeFile(
      join(app, "routes", "_404.tsx"),
      'import { notFound } from "@kamski-js/frontend";\n' +
        'export const mode = "ssg";\n' +
        "export function load() { return notFound(); }\n" +
        "export default function NotFound() { return <h1>never rendered</h1>; }\n",
    );
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("falls back to the plain 404 when the 404 page does not render", async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("not found");
  });
});
