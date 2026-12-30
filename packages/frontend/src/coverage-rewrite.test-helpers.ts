import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveConfig } from "./config.ts";
import { writeBuildManifest } from "./server/build-manifest.ts";

export const entryBase = [
  "export const pageDeclarations = { '/live': { render: 'server' } };",
  "export const layoutDeclarations = {};",
  "export const endpointList = [];",
  "export const features = { endpointCount: 0, hasLoad: true };",
  "export const middleware = null;",
  "export const hooks = null;",
  "export const openApiDocument = null;",
  "export const islandTriggers = {};",
  "export async function renderAll() { return []; }",
  "export async function renderRoute() { return { skipped: true }; }",
  "export async function renderRuntimeRoute() { return { title: 'live', meta: undefined, page: { bodyHtml: '<main>live</main>', islands: [] } }; }",
  "export async function renderFeeds() { return []; }",
  "export async function enumerateStaticPaths() { return {}; }",
];

export async function builtRoot(
  entryLines: string[],
  trustedClientIpHeader?: string,
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-node-"));
  await writeBuildManifest(root, {
    config: resolveConfig({ title: "node", trustedClientIpHeader }),
    feedPaths: [],
    hasError: false,
    hasNotfound: false,
    pages: ["/live"],
    staticHeaderRules: [],
    stylesheets: [],
  });
  const serverDir = join(root, ".kamski", "internal", "server");
  await mkdir(serverDir, { recursive: true });
  await mkdir(join(root, "dist"), { recursive: true });
  await writeFile(join(serverDir, "entry-server.js"), entryLines.join("\n"));
  return root;
}

function xorByte(left: number, right: number): number {
  let result = 0;
  let place = 1;
  for (let bit = 0; bit < 8; bit += 1) {
    if (Math.floor(left / place) % 2 !== Math.floor(right / place) % 2) {
      result += place;
    }
    place *= 2;
  }
  return result;
}

export function frame(opcode: number, payload: Buffer, masked: boolean): Buffer {
  const mask = Buffer.from([1, 2, 3, 4]);
  const maskedPayload = Buffer.from(payload);
  if (masked) {
    for (const [index, byte] of maskedPayload.entries()) {
      maskedPayload[index] = xorByte(byte, [1, 2, 3, 4][index % 4] ?? 0);
    }
  }
  const maskBit = masked ? 128 : 0;
  const header = ((): Buffer => {
    if (payload.length < 126) {
      return Buffer.from([128 + opcode, maskBit + payload.length]);
    }
    if (payload.length < 65_536) {
      return Buffer.from([
        128 + opcode,
        maskBit + 126,
        Math.floor(payload.length / 256),
        payload.length % 256,
      ]);
    }
    const large = Buffer.alloc(10);
    large[0] = 128 + opcode;
    large[1] = maskBit + 127;
    large.writeBigUInt64BE(BigInt(payload.length), 2);
    return large;
  })();
  return masked
    ? Buffer.concat([header, mask, maskedPayload])
    : Buffer.concat([header, maskedPayload]);
}

export function collect(socket: Socket): { data(): Buffer; waitFor(bytes: number): Promise<void> } {
  let buffer = Buffer.alloc(0);
  const waiters: { bytes: number; resolve(): void }[] = [];
  socket.on("data", (chunk: Buffer) => {
    buffer = Buffer.concat([buffer, chunk]);
    for (const waiter of waiters.splice(0)) {
      if (buffer.length >= waiter.bytes) {
        waiter.resolve();
      } else {
        waiters.push(waiter);
      }
    }
  });
  return {
    data: () => buffer,
    waitFor: async (bytes: number): Promise<void> => {
      if (buffer.length >= bytes) {
        return;
      }
      await new Promise<void>((resolvePromise) => {
        waiters.push({ bytes, resolve: resolvePromise });
      });
    },
  };
}

export async function upgrade(
  port: number,
  path: string,
  options: { headers?: Record<string, string>; withKey?: boolean } = {},
): Promise<{ received: ReturnType<typeof collect>; socket: Socket }> {
  const { headers = {}, withKey = true } = options;
  const socket = connect(port, "127.0.0.1");
  await new Promise<void>((resolvePromise) => {
    socket.once("connect", resolvePromise);
  });
  const received = collect(socket);
  socket.write(
    [
      `GET ${path} HTTP/1.1`,
      `Host: 127.0.0.1:${port}`,
      "Upgrade: websocket",
      "Connection: Upgrade",
      ...(withKey ? ["Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=="] : []),
      ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
      "Sec-WebSocket-Version: 13",
      "",
      "",
    ].join("\r\n"),
  );
  return { received, socket };
}
