import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { startDevServer, type DevServer } from "./dev/dev.ts";
import { copyFixture } from "./fixture.test-helpers.ts";

describe("dev server streaming pages", () => {
  let server: DevServer;
  let base = "";
  beforeAll(async () => {
    server = await startDevServer(await copyFixture("mini-stream"), { port: 0 });
    base = `http://127.0.0.1:${server.port}`;
  }, 60_000);
  afterAll(async () => {
    await server.close();
  });

  it("delivers a streaming page progressively, shell first", async () => {
    const res = await fetch(`${base}/live?gate=1`);
    expect(res.status).toBe(200);
    if (res.body === null) {
      throw new Error("response body missing");
    }
    const reader = res.body.getReader(),
      decoder = new TextDecoder();
    let received = "";
    const readUntilShell = async (): Promise<void> => {
      if (received.includes("loading slow")) {
        return;
      }
      const { done, value } = await reader.read();
      if (done) {
        throw new Error("stream ended before the shell arrived");
      }
      received += decoder.decode(value, { stream: true });
      await readUntilShell();
    };
    await readUntilShell();
    expect(received).not.toContain("slow content");
    const released = await fetch(`${base}/api/release`, { method: "POST" });
    expect(released.status).toBe(200);
    const readRest = async (): Promise<void> => {
      const { done, value } = await reader.read();
      if (done) {
        return;
      }
      received += decoder.decode(value, { stream: true });
      await readRest();
    };
    await readRest();
    expect(received).toContain("live stream");
    expect(received).toContain("fast content");
    expect(received).toContain("slow content");
    expect(received).toContain("inside boundary");
    expect(received).toContain("/@vite/client");
    expect(received).toContain("/__kamski/reload");
    expect(received.trimEnd().endsWith("</html>")).toBe(true);
  });

  it("renders boundary errors into the streamed page", async () => {
    const res = await fetch(`${base}/broken`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("broken stream");
    expect(body).toContain("custom error display");
    expect(body).toContain("internal error");
  });

  it("serves the cached streaming page", async () => {
    const res = await fetch(`${base}/cached`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("stream cached count 1");
    expect(body).toContain("cached async content");
  });
});
