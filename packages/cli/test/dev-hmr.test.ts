import { mkdir, readFile, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startDevServer, type DevServer } from "../src/dev/dev.ts";
import { copyFixture, until } from "./fixture-helpers.ts";

describe("dev server with middleware files", () => {
  it("generates the entry with a root middleware and applies it in dev", async () => {
    const app = await copyFixture("mini-nested");
    await writeFile(
      join(app, "routes", "_middleware.ts"),
      'import type { Middleware } from "@kamski-js/frontend";\n' +
        "const middleware: Middleware = async (request, next) => {\n" +
        "  const response = await next();\n" +
        '  response.headers.set("x-dev-middleware", "applied");\n' +
        "  return response;\n" +
        "};\n" +
        "export default middleware;\n",
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/`);
      expect(res.status).toBe(200);
      expect(res.headers.get("x-dev-middleware")).toBe("applied");
      expect(await res.text()).toContain("<h1>nested home</h1>");
      const entry = await readFile(join(app, ".kamski", "internal", "entry-server.tsx"), "utf8");
      expect(entry).toContain("export const middleware: Middleware | null = middlewareFn;");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("ignores a nested middleware file when generating the entry", async () => {
    const app = await copyFixture("mini-nested");
    await mkdir(join(app, "routes", "blog"), { recursive: true });
    await writeFile(
      join(app, "routes", "blog", "_middleware.ts"),
      'import type { Middleware } from "@kamski-js/frontend";\n' +
        "const middleware: Middleware = async (_request, next) => next();\n" +
        "export default middleware;\n",
    );
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/blog/one`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("post one");
      const entry = await readFile(join(app, ".kamski", "internal", "entry-server.tsx"), "utf8");
      expect(entry).not.toContain("middlewareFn");
    } finally {
      await server.close();
    }
  }, 60_000);
});

describe("dev server HMR", () => {
  let server: DevServer;
  let app = "";
  let base = "";
  beforeAll(async () => {
    app = await copyFixture("mini-nested");
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("injects the Vite HMR client into pages alongside the reload client", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toMatch(
      /<script type="module" src="\/@vite\/client" nonce="[A-Za-z0-9_-]+"><\/script>/u,
    );
    expect(html).toContain("/__kamski/reload");
  });

  it("serves the Vite client through the embedded Vite server", async () => {
    const res = await fetch(`${base}/@vite/client`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("javascript");
    expect(await res.text()).toContain("createHotContext");
  });

  it("serves island modules transformed with prefresh HMR registration", async () => {
    const entry = await fetch(`${base}/assets/islands/Frame.js`);
    expect(entry.status).toBe(200);
    expect(entry.headers.get("content-type")).toContain("javascript");
    expect(await entry.text()).toContain('"/islands/Frame.tsx"');
    const res = await fetch(`${base}/islands/Frame.tsx`);
    expect(res.status).toBe(200);
    const code = await res.text();
    expect(code).toContain("createHotContext");
    expect(code).toContain("__PREFRESH__");
    expect(code).toContain("frame");
  });

  it("falls back to a 404 for island modules that cannot be transformed", async () => {
    const res = await fetch(`${base}/assets/islands/Missing.js`);
    expect(res.status).toBe(404);
  });

  it("falls through to normal handling for Vite paths the middleware does not own", async () => {
    const res = await fetch(`${base}/@does-not-exist`);
    expect(res.status).toBe(404);
    expect(await res.text()).toContain("nested not found");
  });

  it("applies island edits through HMR without a full reload notification", async () => {
    const controller = new AbortController();
    const sse = await fetch(`${base}/__kamski/reload`, { signal: controller.signal });
    if (sse.body === null) {
      throw new Error("SSE body missing");
    }
    const reader = sse.body.getReader();
    const decoder = new TextDecoder();
    let received = "";
    const reading = (async () => {
      const step = async (): Promise<void> => {
        const { done, value } = await reader.read();
        if (done) {
          return;
        }
        received += decoder.decode(value);
        await step();
      };
      await step();
    })();
    try {
      const islandFile = join(app, "islands", "Frame.tsx");
      const original = await readFile(islandFile, "utf8");
      const state = server.stats,
        buildsBefore = state.builds,
        broadcastsBefore = state.broadcasts;
      await writeFile(islandFile, original.replace("frame", "framed"));
      const ssrUpdated = await until(async () => {
        const res = await fetch(`${base}/`);
        return (await res.text()).includes("framed outer");
      }, 30_000);
      expect(ssrUpdated).toBe(true);
      const settled = await until(
        () => state.builds > buildsBefore && !state.building && !state.dirty,
        30_000,
      );
      expect(settled).toBe(true);
      const moduleRes = await fetch(`${base}/@fs/${islandFile}`);
      expect(moduleRes.status).toBe(200);
      const code = await moduleRes.text();
      expect(code).toContain("framed");
      expect(code).toContain("__PREFRESH__");
      expect(state.broadcasts).toBe(broadcastsBefore);
      expect(received).not.toContain("data: reload");
      await writeFile(islandFile, original);
    } finally {
      controller.abort();
      await reading.catch(() => {});
    }
  }, 60_000);
});

describe("dev server Vite delegation boundaries", () => {
  it("serves the generated entry under /.kamski/ through Vite", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/.kamski/internal/entry-server.tsx`);
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("renderRoute");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("does not serve route source files that are outside the delegated prefixes", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/routes/_layout.tsx`);
      expect(res.status).toBe(404);
      expect(await res.text()).toContain("nested not found");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("falls through to normal handling for a missing island module", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/islands/Ghost.tsx`, {
        signal: AbortSignal.timeout(15_000),
      });
      expect(res.status).toBe(404);
      expect(await res.text()).toContain("nested not found");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("only treats /assets/islands/*.js paths as island modules", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/0123456789abcdeFrame.js`);
      expect(res.status).toBe(404);
      expect(await res.text()).toContain("nested not found");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("resolves kamski to the framework source and uses the preact jsx runtime", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const mod = await (await fetch(`http://127.0.0.1:${server.port}/islands/Frame.tsx`)).text();
      expect(mod).toContain("packages/frontend/src/index.ts");
      expect(mod).toContain("preact_jsx-dev-runtime");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("accepts HMR websocket upgrades on the dev port", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    try {
      const head = await new Promise<string>((resolvePromise, rejectPromise) => {
        const socket = connect(server.port, "127.0.0.1", () => {
          socket.write(
            "GET / HTTP/1.1\r\n" +
              "Host: 127.0.0.1\r\n" +
              "Upgrade: websocket\r\n" +
              "Connection: Upgrade\r\n" +
              "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n" +
              "Sec-WebSocket-Version: 13\r\n" +
              "Sec-WebSocket-Protocol: vite-hmr\r\n\r\n",
          );
        });
        let received = "";
        socket.on("data", (chunk) => {
          received += chunk.toString();
          if (received.includes("\r\n\r\n")) {
            socket.destroy();
            resolvePromise(received.split("\r\n")[0] ?? "");
          }
        });
        socket.on("error", rejectPromise);
        setTimeout(() => {
          socket.destroy();
          rejectPromise(new Error("no upgrade response"));
        }, 10_000);
      });
      expect(head).toContain("101");
    } finally {
      await server.close();
    }
  }, 60_000);

  it("broadcasts a reload when a page file is added", async () => {
    const app = await copyFixture("mini-nested");
    const server = await startDevServer(app, { port: 0 });
    const base = `http://127.0.0.1:${server.port}`;
    const controller = new AbortController();
    try {
      const sse = await fetch(`${base}/__kamski/reload`, { signal: controller.signal });
      if (sse.body === null) {
        throw new Error("SSE body missing");
      }
      const reader = sse.body.getReader();
      const decoder = new TextDecoder();
      let received = "";
      const reading = (async () => {
        const step = async (): Promise<void> => {
          const { done, value } = await reader.read();
          if (done) {
            return;
          }
          received += decoder.decode(value);
          await step();
        };
        await step();
      })();
      await writeFile(
        join(app, "routes", "added.tsx"),
        "export default function Added() {\n  return <main>added page</main>;\n}\n",
      );
      const notified = await until(() => received.includes("data: reload"), 30_000);
      expect(notified).toBe(true);
      const res = await fetch(`${base}/added`);
      expect(await res.text()).toContain("added page");
      controller.abort();
      await reading.catch(() => {});
    } finally {
      controller.abort();
      await server.close();
    }
  }, 90_000);
});

async function fetchOkText(url: string): Promise<string> {
  const res = await fetch(url);
  expect(res.status).toBe(200);
  return res.text();
}

async function loadClientGraph(base: string, app: string): Promise<string> {
  const shellHtml = await fetchOkText(`${base}/app/items`);
  const loaderSrc = /\/@fs\/[^"]*entry-client\.tsx/u.exec(shellHtml)?.[0] ?? "";
  const loaderCode = await fetchOkText(`${base}${loaderSrc}`);
  const pageSrc = /\/assets\/pages\/app-items-[a-z0-9]+\.js/u.exec(loaderCode)?.[0] ?? "";
  const entryCode = await fetchOkText(`${base}${pageSrc}`);
  const modulePaths = [...entryCode.matchAll(/"(?<path>\/@fs\/[^"]+)"/gu)].map(
    (match) => match.groups?.path ?? "",
  );
  expect(modulePaths.length).toBeGreaterThan(0);
  await Promise.all(modulePaths.map(async (modulePath) => fetchOkText(`${base}${modulePath}`)));
  await fetchOkText(`${base}/@fs/${join(app, "lib", "api.ts")}`);
  return pageSrc;
}

interface ReloadFeed {
  received(): string;
  reading: Promise<void>;
}

async function collectReloads(base: string, controller: AbortController): Promise<ReloadFeed> {
  const sse = await fetch(`${base}/__kamski/reload`, { signal: controller.signal });
  if (sse.body === null) {
    throw new Error("SSE body missing");
  }
  const reader = sse.body.getReader();
  const decoder = new TextDecoder();
  let received = "";
  const reading = (async () => {
    const step = async (): Promise<void> => {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      received += decoder.decode(value);
      await step();
    };
    await step();
  })();
  return { received: () => received, reading };
}

async function editAndSettle(server: DevServer, file: string, content: string): Promise<void> {
  const buildsBefore = server.stats.builds;
  await writeFile(file, content);
  const settled = await until(
    () => server.stats.builds > buildsBefore && !server.stats.building && !server.stats.dirty,
    30_000,
  );
  expect(settled).toBe(true);
}

describe("dev server SPA HMR", () => {
  it("applies client page and shared module edits through HMR without a reload notification", async () => {
    const app = await copyFixture("mini-spa");
    const server = await startDevServer(app, { port: 0 });
    const base = `http://127.0.0.1:${server.port}`;
    const controller = new AbortController();
    try {
      await loadClientGraph(base, app);
      const feed = await collectReloads(base, controller);
      try {
        const broadcastsBefore = server.stats.broadcasts;
        const pageFile = join(app, "routes", "app", "items", "index.tsx");
        const original = await readFile(pageFile, "utf8");
        await editAndSettle(
          server,
          pageFile,
          original.replace("<ul>", '<ul aria-label="edited items">'),
        );
        const pageCode = await fetchOkText(`${base}/@fs/${pageFile}`);
        expect(pageCode).toContain("edited items");
        expect(pageCode).toContain("__PREFRESH__");
        expect(server.stats.broadcasts).toBe(broadcastsBefore);
        expect(feed.received()).not.toContain("data: reload");
        const apiFile = join(app, "lib", "api.ts");
        const apiOriginal = await readFile(apiFile, "utf8");
        await editAndSettle(server, apiFile, `${apiOriginal}\nexport const edited = true;\n`);
        expect(server.stats.broadcasts).toBe(broadcastsBefore);
        expect(feed.received()).not.toContain("data: reload");
      } finally {
        controller.abort();
        await feed.reading.catch(() => {});
      }
    } finally {
      controller.abort();
      await server.close();
    }
  }, 90_000);
});
