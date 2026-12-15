import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startServer, type RuntimeServer } from "@kamski-js/frontend/node";
import { buildApp } from "../src/build/build.ts";
import { clientPageSlug } from "@kamski-js/frontend/internal";
import { startDevServer, type DevServer } from "../src/dev/dev.ts";
import { builtFixture, copyFixture, until } from "./fixture-helpers.ts";

async function crawlDevModules(
  base: string,
  starts: readonly string[],
): Promise<Map<string, string>> {
  const seen = new Map<string, string>();
  const visit = async (path: string): Promise<void> => {
    if (seen.has(path)) {
      return;
    }
    seen.set(path, "");
    const res = await fetch(`${base}${path}`);
    expect(res.status, path).toBe(200);
    const text = await res.text();
    seen.set(path, text);
    const specs = new Set<string>();
    for (const match of text.matchAll(/(?:from\s*|import\s*\(?\s*)"\/[^"]+"/gu)) {
      specs.add(match[0].slice(match[0].indexOf('"') + 1, -1));
    }
    for (const match of text.matchAll(/"\/assets\/pages\/[^"]+\.js"/gu)) {
      specs.add(match[0].slice(1, -1));
    }
    await Promise.all(
      [...specs]
        .filter((spec) => !spec.startsWith("/node_modules/") && spec !== "/__kamski/reload")
        .map(async (spec) => visit(spec)),
    );
  };
  await Promise.all(starts.map(async (path) => visit(path)));
  return seen;
}

async function readServerEntry(app: string): Promise<string> {
  const entry = await readFile(
    join(app, ".kamski", "internal", "server", "entry-server.js"),
    "utf8",
  );
  return entry;
}

describe("buildApp browser-rendered pages", () => {
  it("emits one chunk per client page and a loader carrying the route table", async () => {
    const app = await copyFixture("mini-spa");
    const result = await buildApp(app);
    expect(result.skipped).toContain("/app/items");
    expect(result.skipped).toContain("/app/items/[id]");
    expect(result.skipped).toContain("/status");
    expect(result.written).toContain(join("dist", "index.html"));
    expect(existsSync(join(app, "dist", "app"))).toBe(false);
    const pageChunks = await readdir(join(app, "dist", "assets", "pages"));
    expect(pageChunks).toHaveLength(2);
    expect(pageChunks.every((file) => file.endsWith(".js"))).toBe(true);
    const loader = await readFile(join(app, "dist", "assets", "client.js"), "utf8");
    const assets = await readdir(join(app, "dist", "assets"));
    const shared = await Promise.all(
      assets
        .filter((file) => file.startsWith("shared-") && file.endsWith(".js"))
        .map(async (file) => readFile(join(app, "dist", "assets", file), "utf8")),
    );
    const bundle = [loader, ...shared].join("\n");
    expect(bundle).toContain("/app/items/[id]");
    expect(bundle).toContain("/assets/pages/");
    const home = await readFile(join(app, "dist", "index.html"), "utf8");
    expect(home).toContain("mini-spa home");
    expect(home).toContain("/assets/client.js");
    const pageBundle = (
      await Promise.all(
        pageChunks.map(async (file) =>
          readFile(join(app, "dist", "assets", "pages", file), "utf8"),
        ),
      )
    ).join("\n");
    const allBundle = [bundle, pageBundle].join("\n");
    const serverEntry = await readServerEntry(app);
    expect(serverEntry).not.toContain("a multipart request body must be an object");
    expect(serverEntry).toContain("available in the browser");
    expect(allBundle).toContain("layout loading");
    expect(allBundle).toContain("layout missing item");
    expect(allBundle).not.toContain("app shell");
    expect(existsSync(join(app, ".kamski", "images.ts"))).toBe(true);
    const sitemap = await readFile(join(app, "dist", "sitemap.xml"), "utf8");
    expect(sitemap).toContain("<loc>https://mini-spa.example/</loc>");
    expect(sitemap).toContain("<loc>https://mini-spa.example/status</loc>");
    expect(sitemap).toContain("<loc>https://mini-spa.example/app/items</loc>");
    expect(sitemap).toContain("<loc>https://mini-spa.example/app/items/lamp</loc>");
    expect(sitemap).toContain("<loc>https://mini-spa.example/app/items/desk</loc>");
    const headers = await readFile(join(app, "dist", "_headers"), "utf8");
    expect(headers).toContain("/assets/*\n\tCache-Control: public, max-age=3600");
    expect(headers).toContain(
      "/assets/shared-*.js\n\tCache-Control: public, max-age=31536000, immutable",
    );
  }, 60_000);
});

describe("buildApp browser boundary", () => {
  it("rejects a server-only import inside a browser-rendered page", async () => {
    const app = await copyFixture("mini-spa");
    const pagePath = join(app, "routes", "app", "items", "index.tsx");
    const source = await readFile(pagePath, "utf8");
    await writeFile(
      pagePath,
      `import { readFileSync } from "node:fs";\n${source}\nvoid readFileSync;\n`,
    );
    await expect(buildApp(app)).rejects.toThrow("the browser bundle must not import");
  }, 60_000);

  it("rejects an endpoint import inside a browser-rendered page", async () => {
    const app = await copyFixture("mini-spa");
    const pagePath = join(app, "routes", "app", "items", "index.tsx");
    const source = await readFile(pagePath, "utf8");
    await writeFile(
      pagePath,
      `import itemsEndpoint from "../../../endpoints/items.ts";\n${source}\nvoid itemsEndpoint;\n`,
    );
    await expect(buildApp(app)).rejects.toThrow("endpoint declarations run on the server");
  }, 60_000);

  it("rejects backend, raw code, and environment imports inside a browser-rendered page", async () => {
    const secret = "integration-development-secret-0123456789",
      variants: readonly { files: Record<string, string>; prefix: string }[] = [
        {
          files: {},
          prefix: `import { defineSecret } from "@kamski-js/backend";\nconsole.log(defineSecret({ name: "X", developmentDefault: "${secret}" }).developmentDefault);\n`,
        },
        {
          files: {
            "secrets.ts": `import { defineSecret } from "@kamski-js/backend";\nexport const spec = defineSecret({ name: "X", developmentDefault: "${secret}" });\n`,
          },
          prefix:
            'import { spec } from "../../../secrets.ts";\nconsole.log(spec.developmentDefault);\n',
        },
        {
          files: { "secrets.ts": `export const value = "${secret}";\n` },
          prefix: 'import raw from "../../../secrets.ts?raw";\nconsole.log(raw);\n',
        },
        {
          files: { ".env": `VITE_REPRO_SECRET=${secret}\n` },
          prefix: "console.log(import.meta.env.VITE_REPRO_SECRET);\n",
        },
        {
          files: {},
          prefix: 'const name = "../../../data.ts";\nvoid import(name);\n',
        },
        {
          files: { ".env": `REPRO_SECRET=${secret}\n` },
          prefix: 'import raw from "../../../.env?raw";\nconsole.log(raw);\n',
        },
      ];
    await Promise.all(
      variants.map(async (variant) => {
        const app = await copyFixture("mini-spa"),
          pagePath = join(app, "routes", "app", "items", "index.tsx"),
          source = await readFile(pagePath, "utf8");
        await Promise.all(
          Object.entries(variant.files).map(async ([name, body]) => {
            await writeFile(join(app, name), body);
          }),
        );
        await writeFile(pagePath, `${variant.prefix}${source}`);
        await expect(buildApp(app)).rejects.toThrow(
          /server-only|embed the file|environment|literal specifier/u,
        );
      }),
    );
  }, 120_000);

  it("ships raw text content and keeps environment values out of the chunk", async () => {
    const app = await copyFixture("mini-spa"),
      pagePath = join(app, "routes", "app", "items", "index.tsx"),
      source = await readFile(pagePath, "utf8"),
      secret = "integration-environment-secret-0123456789";
    await writeFile(join(app, "guide.md"), "raw guide text\n");
    await writeFile(join(app, ".env"), `VITE_REPRO_SECRET=${secret}\n`);
    await writeFile(
      pagePath,
      `import guide from "../../../guide.md?raw";\nconsole.log(guide);\n${source}`,
    );
    await buildApp(app);
    const pageChunks = await readdir(join(app, "dist", "assets", "pages")),
      chunks = await Promise.all(
        pageChunks.map(async (file) =>
          readFile(join(app, "dist", "assets", "pages", file), "utf8"),
        ),
      ),
      bundle = chunks.join("\n");
    expect(bundle).toContain("raw guide text");
    expect(bundle).not.toContain(secret);
  }, 60_000);

  it("rejects a public file sitting on a browser-rendered page path", async () => {
    const app = await copyFixture("mini-spa");
    await mkdir(join(app, "public", "app"), { recursive: true });
    await writeFile(join(app, "public", "app", "items.html"), "<p>shadow</p>\n");
    await expect(buildApp(app)).rejects.toThrow(/public|collision|runtime/iu);
  }, 60_000);
});

describe("buildApp server directory boundary", () => {
  it("rejects a server directory import inside a browser-rendered page", async () => {
    const app = await copyFixture("mini-spa");
    await mkdir(join(app, "server"), { recursive: true });
    await writeFile(join(app, "server", "passwords.ts"), "export const hash = 1;\n");
    const pagePath = join(app, "routes", "app", "items", "index.tsx");
    const source = await readFile(pagePath, "utf8");
    await writeFile(
      pagePath,
      `import { hash } from "../../../server/passwords.ts";\n${source}\nvoid hash;\n`,
    );
    await expect(buildApp(app)).rejects.toThrow(
      'server-only modules (the "server/" directory) run on the server',
    );
  }, 60_000);
});

describe("runtime server browser-rendered pages", () => {
  let server: RuntimeServer;
  let base = "";
  beforeAll(async () => {
    const app = await builtFixture("mini-spa");
    server = await startServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves the shell with layout and client root on client page paths only", async () => {
    const list = await fetch(`${base}/app/items`);
    expect(list.status).toBe(200);
    const listHtml = await list.text();
    expect(listHtml).toContain("data-kamski-client-root");
    expect(listHtml).toContain("layout loading");
    expect(listHtml).toContain('aria-busy="true"');
    expect(listHtml).toContain("app shell");
    expect(listHtml).toContain("<title>Items</title>");
    expect(listHtml).toContain("/assets/client.js");
    expect(list.headers.get("content-security-policy")).toContain("script-src 'self' 'nonce-");
    const detail = await fetch(`${base}/app/items/lamp`);
    expect(detail.status).toBe(200);
    expect(await detail.text()).toContain("data-kamski-client-root");
    const missing = await fetch(`${base}/app/unknown`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain("mini-spa not found");
  });

  it("keeps static and server pages on their own paths beside the shell", async () => {
    const home = await fetch(`${base}/`);
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("mini-spa home");
    const status = await fetch(`${base}/status`);
    expect(status.status).toBe(200);
    expect(await status.text()).toContain("2 items");
    const api = await fetch(`${base}/api/items`);
    expect(api.status).toBe(200);
    expect(await api.text()).toContain('"name":"Lamp"');
  });

  it("answers 404 for POST to a browser-rendered page", async () => {
    const res = await fetch(`${base}/app/items`, { method: "POST" });
    expect(res.status).toBe(404);
  });
});

describe("dev server browser-rendered pages", () => {
  let server: DevServer;
  let app = "";
  let base = "";
  beforeAll(async () => {
    app = await copyFixture("mini-spa");
    server = await startDevServer(app, { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("serves the shell and the page chunk in dev", async () => {
    const shell = await fetch(`${base}/app/items/lamp`);
    expect(shell.status).toBe(200);
    const shellHtml = await shell.text();
    expect(shellHtml).toContain("data-kamski-client-root");
    expect(shellHtml).toContain("layout loading");
    expect(shellHtml).toContain("app shell");
    const loaderTag = /<script type="module" src="\/@fs\/[^"]*entry-client[^"]*"/u.exec(shellHtml);
    expect(loaderTag).not.toBeNull();
    const loader = loaderTag?.[0].split('"').at(3) ?? "";
    const chunkPath = `/assets/pages/${clientPageSlug("/app/items")}.js`,
      chunk = await fetch(`${base}${chunkPath}`);
    expect(chunk.status).toBe(200);
    expect(chunk.headers.get("content-type")).toContain("text/javascript");
    const modules = await crawlDevModules(base, [loader, chunkPath]),
      paths = [...modules.keys()],
      graph = [...modules.values()].join("\n");
    expect(paths.some((path) => path.endsWith("/routes/app/items/index.tsx"))).toBe(true);
    expect(paths.some((path) => path.endsWith("/routes/app/items/[id].tsx"))).toBe(true);
    expect(paths.some((path) => path.endsWith("/lib/api.ts"))).toBe(true);
    expect(graph).toContain("layout loading");
    expect(paths.some((path) => path.endsWith("/routes/_layout.tsx"))).toBe(true);
    expect(paths.some((path) => path.endsWith("/.kamski/images.ts"))).toBe(true);
    expect(chunk.headers.get("cache-control")).toBeNull();
    const missing = await fetch(`${base}/app/unknown`);
    expect(missing.status).toBe(404);
  }, 60_000);

  it("broadcasts a full reload when a layout file changes", async () => {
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
      const pagePath = join(app, "routes", "app", "_layout.tsx");
      const source = await readFile(pagePath, "utf8");
      await writeFile(pagePath, source.replace("app shell", "app frame"));
      const notified = await until(() => received.includes("data: reload"), 30_000);
      expect(notified).toBe(true);
    } finally {
      controller.abort();
      await reading.catch(() => {});
    }
  }, 90_000);

  it("answers 500 while a browser-rendered page imports the server directory", async () => {
    await mkdir(join(app, "server"), { recursive: true });
    await writeFile(join(app, "server", "passwords.ts"), "export const hash = 1;\n");
    const pagePath = join(app, "routes", "app", "items", "index.tsx");
    const source = await readFile(pagePath, "utf8");
    await writeFile(
      pagePath,
      `import { hash } from "../../../server/passwords.ts";\n${source}\nvoid hash;\n`,
    );
    try {
      const failed = await until(async () => {
        const res = await fetch(`${base}/`);
        return res.status === 500 && (await res.text()).includes("build failed");
      }, 30_000);
      expect(failed).toBe(true);
    } finally {
      await writeFile(pagePath, source);
      await rm(join(app, "server"), { force: true, recursive: true });
    }
    const recovered = await until(async () => {
      const res = await fetch(`${base}/`);
      return res.status === 200;
    }, 30_000);
    expect(recovered).toBe(true);
  }, 90_000);
});
