import { describe, expect, it, vi } from "vite-plus/test";
import { defineHealth, defineLifecycle } from "./lifecycle.ts";
import { listen } from "./server/node.ts";

function deferred(): { promise: Promise<void>; resolve(): void } {
  const state: { resolve(): void } = { resolve: () => {} };
  const promise = new Promise<void>((resolvePromise) => {
    state.resolve = resolvePromise;
  });
  return {
    promise,
    resolve: () => {
      state.resolve();
    },
  };
}

describe("graceful shutdown", () => {
  it("drains in-flight requests and runs the shutdown hook after", async () => {
    const gate = deferred(),
      order: string[] = [],
      lifecycle = defineLifecycle({
        onShutdown: () => {
          order.push("hook");
        },
        signals: false,
      });
    defineHealth({ lifecycle });
    const server = await listen(
      async (request) => {
        if (new URL(request.url).pathname === "/readyz") {
          return new Response(lifecycle.shuttingDown ? "down" : "up", {
            status: lifecycle.shuttingDown ? 503 : 200,
          });
        }
        order.push("start");
        await gate.promise;
        order.push("finish");
        return new Response("done");
      },
      { lifecycle, port: 0 },
    );
    const pending = fetch(`http://127.0.0.1:${server.port}/work`);
    await vi.waitFor(() => {
      expect(order).toEqual(["start"]);
    });
    const shuttingDown = server.shutdown();
    expect(server.shuttingDown).toBe(true);
    expect(lifecycle.shuttingDown).toBe(true);
    gate.resolve();
    const response = await pending;
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe("done");
    await shuttingDown;
    await server.close();
    expect(order).toEqual(["start", "finish", "hook"]);
  });

  it("answers 503 on a kept-alive connection while draining and still serves health", async () => {
    const gate = deferred(),
      lifecycle = defineLifecycle({ signals: false });
    defineHealth({ lifecycle });
    const server = await listen(
      async (request) => {
        const { pathname } = new URL(request.url);
        if (pathname === "/readyz") {
          return new Response("ready", { status: lifecycle.shuttingDown ? 503 : 200 });
        }
        await gate.promise;
        return new Response("done");
      },
      { lifecycle, port: 0 },
    );
    const { connect } = await import("node:net");
    const open = async (secondPath: string): Promise<() => Promise<string>> => {
      const socket = connect(server.port, "127.0.0.1");
      await new Promise<void>((resolvePromise) => {
        socket.once("connect", resolvePromise);
      });
      let received = "";
      socket.on("error", () => {});
      socket.on("data", (chunk: Buffer) => {
        received += chunk.toString();
      });
      socket.write("GET /work HTTP/1.1\r\nhost: localhost\r\nconnection: keep-alive\r\n\r\n");
      return async (): Promise<string> => {
        socket.write(`GET ${secondPath} HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n`);
        await new Promise<void>((resolvePromise) => {
          socket.once("close", resolvePromise);
        });
        return received;
      };
    };
    const other = await open("/other"),
      ready = await open("/readyz");
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 30);
    });
    const shuttingDown = server.shutdown();
    const otherDone = other(),
      readyDone = ready();
    gate.resolve();
    await expect(otherDone).resolves.toContain("503");
    await expect(otherDone).resolves.toContain("shutting down");
    await expect(readyDone).resolves.toContain("503");
    await expect(readyDone).resolves.toContain("ready");
    await shuttingDown;
  });
});

describe("shutdown signals and timeout", () => {
  it("forces connections closed after the drain timeout", async () => {
    const lifecycle = defineLifecycle({ drainTimeoutMs: 30, signals: false }),
      server = await listen(
        async () => {
          await new Promise((resolvePromise) => {
            setTimeout(resolvePromise, 5000);
          });
          return new Response("late");
        },
        { lifecycle, port: 0 },
      );
    const pending = fetch(`http://127.0.0.1:${server.port}/slow`).then(
      () => "answered",
      () => "cut",
    );
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 30);
    });
    await server.shutdown();
    await expect(pending).resolves.toBe("cut");
  });

  it("shuts down on a declared signal and removes the listeners", async () => {
    const onShutdown = vi.fn(),
      lifecycle = defineLifecycle({ onShutdown, signals: ["SIGTERM"] }),
      before = process.listenerCount("SIGTERM"),
      server = await listen(async () => new Response("ok"), { lifecycle, port: 0 });
    expect(process.listenerCount("SIGTERM")).toBe(before + 1);
    process.emit("SIGTERM");
    await vi.waitFor(() => {
      expect(onShutdown).toHaveBeenCalledTimes(1);
    });
    expect(process.listenerCount("SIGTERM")).toBe(before);
    await server.shutdown();
  });

  it("marks the exit code when a signal shutdown hook fails", async () => {
    const lifecycle = defineLifecycle({
        onShutdown: () => {
          throw new Error("hook failed");
        },
        signals: ["SIGINT"],
      }),
      server = await listen(async () => new Response("ok"), { lifecycle, port: 0 });
    process.exitCode = undefined;
    process.emit("SIGINT");
    await vi.waitFor(() => {
      expect(process.exitCode).toBe(1);
    });
    process.exitCode = undefined;
    await expect(server.shutdown()).rejects.toThrow("hook failed");
  });

  it("rejects an invalid lifecycle", async () => {
    await expect(
      listen(async () => new Response("ok"), { lifecycle: {} as never, port: 0 }),
    ).rejects.toThrow("defineLifecycle");
  });
});

describe("shutdown listener cleanup", () => {
  it("removes signal listeners on close", async () => {
    const before = process.listenerCount("SIGTERM");
    const lifecycle = defineLifecycle({ signals: ["SIGTERM"] });
    const server = await listen(async () => new Response("ok"), { lifecycle, port: 0 });
    expect(process.listenerCount("SIGTERM")).toBe(before + 1);
    await server.close();
    expect(process.listenerCount("SIGTERM")).toBe(before);
  });
});

describe("shutdown pipelined requests", () => {
  it("answers 503 without a lifecycle and waits for a slow health request", async () => {
    const { connect } = await import("node:net");
    const gate = deferred();
    const plain = await listen(
      async () => {
        await gate.promise;
        return new Response("done");
      },
      { port: 0 },
    );
    const socket = connect(plain.port, "127.0.0.1");
    await new Promise<void>((resolvePromise) => {
      socket.once("connect", resolvePromise);
    });
    let received = "";
    socket.on("error", () => {});
    socket.on("data", (chunk: Buffer) => {
      received += chunk.toString();
    });
    socket.write("GET /work HTTP/1.1\r\nhost: localhost\r\nconnection: keep-alive\r\n\r\n");
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 30);
    });
    const shuttingDown = plain.shutdown();
    socket.write("GET /other HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n");
    gate.resolve();
    await new Promise<void>((resolvePromise) => {
      socket.once("close", resolvePromise);
    });
    expect(received).toContain("503");
    await shuttingDown;

    const lifecycle = defineLifecycle({ signals: false });
    defineHealth({ lifecycle });
    const healthGate = deferred();
    const workGate = deferred();
    const server = await listen(
      async (request) => {
        const { pathname } = new URL(request.url);
        if (pathname === "/readyz") {
          await healthGate.promise;
          return new Response("ready");
        }
        await workGate.promise;
        return new Response("done");
      },
      { lifecycle, port: 0 },
    );
    const second = connect(server.port, "127.0.0.1");
    await new Promise<void>((resolvePromise) => {
      second.once("connect", resolvePromise);
    });
    let secondReceived = "";
    second.on("error", () => {});
    second.on("data", (chunk: Buffer) => {
      secondReceived += chunk.toString();
    });
    second.write("GET /work HTTP/1.1\r\nhost: localhost\r\nconnection: keep-alive\r\n\r\n");
    await new Promise((resolvePromise) => {
      setTimeout(resolvePromise, 30);
    });
    const draining = server.shutdown();
    second.write("GET /readyz HTTP/1.1\r\nhost: localhost\r\nconnection: close\r\n\r\n");
    workGate.resolve();
    setTimeout(() => {
      healthGate.resolve();
    }, 50);
    await new Promise<void>((resolvePromise) => {
      second.once("close", resolvePromise);
    });
    expect(secondReceived).toContain("ready");
    await draining;
  });
});
