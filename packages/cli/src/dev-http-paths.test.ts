import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { renderPage } from "@kamski-js/frontend/internal";
import { h } from "preact";
import { closeServer, fakeModule, rawRequest, startFakeServer } from "./dev.test-helpers.ts";

describe("createRequestHandler path handling", () => {
  it("redirects a trailing-slash URL to the canonical page URL", async () => {
    const module = fakeModule({
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        return {
          meta: undefined,
          page: renderPage(h("main", null, "live-body")),
          title: "live",
        };
      },
    });
    const { server, port } = await startFakeServer(module);
    try {
      const res = await fetch(`http://127.0.0.1:${port}/live/?x=1`, { redirect: "manual" });
      expect(res.status).toBe(308);
      expect(res.headers.get("location")).toBe("/live?x=1");
      const unknown = await fetch(`http://127.0.0.1:${port}/nope/`, { redirect: "manual" });
      expect(unknown.status).toBe(404);
    } finally {
      await closeServer(server);
    }
  });

  it("answers the reload endpoint with a no-cache event stream header", async () => {
    const { server, port } = await startFakeServer(fakeModule());
    try {
      const raw = await rawRequest(
        port,
        "GET /__kamski/reload HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
      );
      expect(raw).toContain("cache-control: no-cache");
      expect(raw).toContain("content-type: text/event-stream");
    } finally {
      await closeServer(server);
    }
  });

  it("serves island directory requests through the vite transform", async () => {
    const vite = {
      middlewares: (
        _req: unknown,
        res: {
          writeHead(status: number, headers: Record<string, string>): void;
          end(body: string): void;
        },
      ): void => {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("vite-served");
      },
      transformRequest: async () => {
        await Promise.resolve();
        return { code: "vite-served" };
      },
    };
    const { server, port } = await startFakeServer(fakeModule(), { vite });
    try {
      const res = await fetch(`http://127.0.0.1:${port}/islands/Counter.tsx`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("vite-served");
    } finally {
      await closeServer(server);
    }
  });

  it("falls back to the vite middleware when a module transform returns nothing", async () => {
    const vite = {
      middlewares: (
        _req: unknown,
        res: {
          writeHead(status: number, headers: Record<string, string>): void;
          end(body: string): void;
        },
      ): void => {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("vite-served");
      },
      transformRequest: async () => {
        await Promise.resolve();
        return null;
      },
    };
    const { server, port } = await startFakeServer(fakeModule(), { vite });
    try {
      const res = await fetch(`http://127.0.0.1:${port}/islands/Counter.tsx`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("vite-served");
    } finally {
      await closeServer(server);
    }
  });

  it("serves direct css and head module requests through the vite transform", async () => {
    const vite = {
      middlewares: (_req: unknown, _res: unknown, next: () => void): void => {
        next();
      },
      transformRequest: async (url: string) => {
        await Promise.resolve();
        return { code: `code for ${url}` };
      },
    };
    const { server, port } = await startFakeServer(fakeModule(), { vite });
    try {
      const css = await fetch(`http://127.0.0.1:${port}/islands/style.css?direct`);
      expect(css.status).toBe(200);
      expect(css.headers.get("content-type")).toContain("text/css");
      expect(await css.text()).toContain("/islands/style.css?direct");
      const spaced = await fetch(`http://127.0.0.1:${port}/islands/my%20file.tsx`);
      expect(await spaced.text()).toContain("/islands/my file.tsx");
      const broken = await fetch(`http://127.0.0.1:${port}/islands/%E0%A4%A.tsx`);
      expect(await broken.text()).toContain("/islands/%E0%A4%A.tsx");
      const head = await fetch(`http://127.0.0.1:${port}/@id/preact`, { method: "HEAD" });
      expect(head.status).toBe(200);
      expect(head.headers.get("content-type")).toContain("text/javascript");
      expect(await head.text()).toBe("");
    } finally {
      await closeServer(server);
    }
  });
});

describe("createRequestHandler island modules", () => {
  it("serves an island module through the vite transform", async () => {
    const vite = {
      middlewares: (_req: unknown, _res: unknown, next: () => void): void => {
        next();
      },
      transformRequest: async () => {
        await Promise.resolve();
        return { code: "island-code" };
      },
    };
    const { server, port, workDir } = await startFakeServer(fakeModule(), { vite });
    try {
      await mkdir(join(workDir, "internal"), { recursive: true });
      await writeFile(join(workDir, "internal", "entry-island-abc.tsx"), "export default 1;");
      const res = await fetch(`http://127.0.0.1:${port}/assets/islands/abc.js`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("island-code");
      const head = await fetch(`http://127.0.0.1:${port}/assets/islands/abc.js`, {
        method: "HEAD",
      });
      expect(head.status).toBe(200);
      await head.text();
      const post = await fetch(`http://127.0.0.1:${port}/assets/islands/abc.js`, {
        method: "POST",
      });
      expect(post.status).toBe(404);
      await post.text();
    } finally {
      await closeServer(server);
    }
  });
});

describe("createRequestHandler error page details", () => {
  it("renders the /500 route with the dev loader when rendering throws", async () => {
    const calls: string[] = [];
    const module = fakeModule({
      renderRoute: async (pattern) => {
        await Promise.resolve();
        calls.push(pattern);
        if (pattern !== "/500") {
          return { skipped: true };
        }
        return {
          meta: undefined,
          page: {
            bodyHtml: "<main>dev-error-body</main>",
            islands: [
              {
                id: 0,
                name: "Badge",
                props: "{}",
                src: "/assets/islands/Badge.js",
                trigger: "load",
              },
            ],
          },
          title: "err",
        };
      },
      renderRuntimeRoute: async () => {
        await Promise.resolve();
        throw new Error("dev render boom");
      },
    });
    const { server, port, workDir } = await startFakeServer(module, { hasError: true });
    try {
      const res = await fetch(`http://127.0.0.1:${port}/live`);
      expect(res.status).toBe(500);
      const html = await res.text();
      expect(html).toContain("dev-error-body");
      expect(html).toContain(
        `src="/@fs/${join(workDir, "internal", "entry-client.tsx").split("\\").join("/").replace(/^\//u, "")}"`,
      );
      expect(html).not.toContain('src="/assets/client.js"');
      expect(calls).toEqual(["/live", "/500"]);
    } finally {
      await closeServer(server);
    }
  });
});
