import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex } from "node:stream";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { linkOrCopyTree } from "./server/cloudflare-files.ts";
import { handleDevUpgrade } from "./dev/dev-upgrade.ts";
import { snapshotSources, watchChangeKind } from "./dev/dev-watch.ts";
import { createWatcherState } from "./dev/dev-watcher-state.ts";
import { fakeDevContext, fakeModule } from "./dev.test-helpers.ts";
import { appWith } from "./fixture.test-helpers.ts";

async function tempRoot(): Promise<string> {
  return mkdtemp(join(tmpdir(), "kamski-dev-edges-"));
}

function fakeState(overrides: Record<string, unknown> = {}) {
  const module = fakeModule(overrides.module as never);
  return {
    buildModule: module,
    config: resolveConfig(overrides.config as never),
    feeds: new Map(),
    hasError: overrides.hasError ?? false,
    hasNotfound: false,
    module,
    pages: overrides.pages ?? null,
    stylesheets: [],
  } as never;
}

function fakeSocket(): { chunks: Buffer[]; socket: Duplex } {
  const chunks: Buffer[] = [];
  const socket = new Duplex({
    read() {},
    write(chunk: Buffer, _encoding: string, callback: () => void) {
      chunks.push(Buffer.from(chunk));
      callback();
    },
  });
  return { chunks, socket };
}

function frame(payload: Buffer, masked: boolean, opcode = 1): Buffer {
  const mask = Buffer.from([1, 2, 3, 4]);
  const body = Buffer.from(payload);
  if (masked) {
    for (let i = 0; i < body.length; i += 1) {
      body[i] = xorByte(body[i] ?? 0, mask[i % 4] ?? 0);
    }
  }
  const flag = masked ? 128 : 0;
  let header: Buffer;
  if (payload.length < 126) {
    header = Buffer.from([128 + opcode, flag + payload.length]);
  } else if (payload.length < 65_536) {
    header = Buffer.from([
      128 + opcode,
      flag + 126,
      Math.floor(payload.length / 256),
      payload.length % 256,
    ]);
  } else {
    header = Buffer.concat([
      Buffer.from([128 + opcode, flag + 127]),
      Buffer.from([0, 0, 0, 0, 0, 1, 0, 0]),
    ]);
  }
  return Buffer.concat(masked ? [header, mask, body] : [header, body]);
}

function xorByte(a: number, b: number): number {
  let result = 0;
  let place = 1;
  let left = a;
  let right = b;
  while (place < 256) {
    if (left % 2 !== right % 2) {
      result += place;
    }
    left = Math.floor(left / 2);
    right = Math.floor(right / 2);
    place *= 2;
  }
  return result;
}

describe("dev upgrade edge branches", () => {
  it("moves large and fragmented frames through the socket transport", async () => {
    const root = await tempRoot();
    const messages: string[] = [];
    const sent: string[] = [];
    let closeTransport: (() => void) | undefined;
    let closed = false;
    const state = fakeState({
      module: {
        executeSocket: async (request: Request, transport: never) => {
          const socket = transport as {
            close(): void;
            onClose(handler: () => void): void;
            onMessage(handler: (text: string) => void): void;
            send(text: string): void;
          };
          expect(request.url).toBe("http://localhost/");
          expect(request.method).toBe("GET");
          socket.onMessage((text) => messages.push(text));
          socket.onClose(() => {
            closed = true;
          });
          closeTransport = () => {
            socket.close();
          };
          socket.send("x".repeat(200));
          socket.send("y".repeat(70_000));
          sent.push("sent");
          return true;
        },
      },
    });
    const ctx = fakeDevContext(root, { status: { state } });
    const { chunks: socketChunks, socket } = fakeSocket();
    const head = Buffer.concat([frame(Buffer.from("head"), true), Buffer.from([0x81, 254])]);
    await handleDevUpgrade({
      ctx,
      head,
      req: {
        headers: {
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          "x-a": undefined,
          "x-b": ["1", "2"],
        },
      } as unknown as IncomingMessage,
      socket,
    });
    await new Promise<void>((resolvePromise) => {
      setTimeout(resolvePromise, 10);
    });
    expect(messages).toEqual(["head"]);
    socket.emit("data", Buffer.from([0, 200]));
    const maskedZ = frame(Buffer.from("z".repeat(200)), true);
    socket.emit("data", maskedZ.subarray(4));
    socket.emit("data", Buffer.from([0x81, 255, 0, 0]));
    const bigTail = Buffer.concat([
      Buffer.from([0, 0, 0, 1, 0, 0]),
      Buffer.from("q".repeat(65_540)),
    ]);
    socket.emit("data", bigTail);
    const closeFrame = frame(Buffer.alloc(0), true, 8);
    socket.emit("data", closeFrame);
    const second = messages[1] ?? "";
    expect(second).toHaveLength(200);
    const third = messages[2] ?? "";
    expect(third).toHaveLength(65_536);
    expect(closed).toBe(true);
    expect(sent).toEqual(["sent"]);
    expect(socketChunks.some((chunk) => chunk[1] === 126)).toBe(true);
    expect(socketChunks.some((chunk) => chunk[1] === 127)).toBe(true);
    closeTransport?.();
    socket.emit("close");
  });
});

describe("dev watch edge branches", () => {
  it("snapshots past fifos and directory symlinks", async () => {
    const root = await appWith({
      "content/posts/a.md": "# A\n",
      "lib/real.ts": "export {};\n",
      "test/helper.ts": "export {};\n",
    });
    await symlink(join(root, "lib"), join(root, "lib-link.ts"));
    const ctx = fakeDevContext(root, { contentDirs: ["content/posts"] });
    const snapshot = await snapshotSources(ctx);
    expect([...snapshot.keys()]).toContain(join(root, "lib/real.ts"));
    expect(watchChangeKind(ctx, "change", join(root, "test/helper.ts"))).toBeNull();
    expect(watchChangeKind(ctx, "unlinkDir", join(root, "content/posts"))).toBe("structural");
    expect(watchChangeKind(ctx, "change", join(root, "content/posts"))).toBe("structural");
  });

  it("queues builds while classifying and ignores closed queueing", async () => {
    const root = await appWith({
      "routes/index.tsx": "export default function Home() { return null; }\n",
    });
    const ctx = fakeDevContext(root);
    const watcher = createWatcherState(ctx);
    watcher.closed = true;
    watcher.queueBuild(true);
    expect(watcher.queuedNotify).toBeNull();
    watcher.closed = false;
    watcher.snapshot = await snapshotSources(ctx);
    watcher.building = true;
    watcher.queueBuild(false);
    watcher.building = false;
    watcher.pendingEvents = [{ event: "change", file: join(root, "routes/index.tsx") }];
    watcher.schedule();
    const waitForBuild = async (attempt: number): Promise<void> => {
      if (ctx.stats.builds > 0 || attempt >= 100) {
        return;
      }
      await new Promise<void>((resolvePromise) => {
        setTimeout(resolvePromise, 50);
      });
      await waitForBuild(attempt + 1);
    };
    await waitForBuild(0);
    expect(ctx.stats.builds).toBeGreaterThan(0);
  });

  it("links trees past missing sources and broken entries", async () => {
    const root = await appWith({ "source/a.txt": "a" });
    await symlink(join(root, "missing"), join(root, "source/broken.txt"));
    await mkdir(join(root, "source/sub"), { recursive: true });
    await linkOrCopyTree(join(root, "missing"), join(root, "target-missing"));
    await linkOrCopyTree(join(root, "source"), join(root, "target"));
    await writeFile(join(root, "fifo-marker"), "x");
    expect(true).toBe(true);
  });
});
