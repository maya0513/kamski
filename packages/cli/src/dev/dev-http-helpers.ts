import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import { toPosix } from "../build/shared.ts";
import { clientIpFromHeaderValue, normalizeClientIp, setClientIp } from "@kamski-js/core/internal";
import type { DevContext } from "./dev-context.ts";
import { devErrorInfo, devErrorResponse } from "./dev-error.ts";

export function loaderSrc(ctx: DevContext): string {
  const entry = join(ctx.workDir, "internal", "entry-client.tsx");
  return `/@fs/${toPosix(entry).replace(/^\//u, "")}`;
}

export function attachClientIp(
  req: IncomingMessage,
  request: Request,
  trustedClientIpHeader: string | undefined,
): void {
  const fromHeader =
      trustedClientIpHeader === undefined
        ? undefined
        : clientIpFromHeaderValue(request.headers.get(trustedClientIpHeader)),
    socket: unknown = req.socket,
    remote: unknown =
      typeof socket === "object" && socket !== null
        ? Reflect.get(socket, "remoteAddress")
        : undefined,
    ip = fromHeader ?? (typeof remote === "string" ? normalizeClientIp(remote) : undefined);
  if (ip !== undefined) {
    setClientIp(request, ip);
  }
}

export async function toRequest(
  req: IncomingMessage,
  trustedClientIpHeader?: string,
): Promise<Request> {
  const host = req.headers.host ?? "localhost";
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) {
      headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
  }
  const method = req.method ?? "GET";
  let body: Buffer | undefined;
  if (method !== "GET" && method !== "HEAD") {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }
    body = Buffer.concat(chunks);
  }
  const request = new Request(`http://${host}${req.url ?? "/"}`, {
    ...(body !== undefined && body.length > 0 ? { body: new Uint8Array(body) } : {}),
    headers,
    method,
  });
  attachClientIp(req, request, trustedClientIpHeader);
  return request;
}

export async function sendResponse(
  res: ServerResponse,
  response: Response,
  pathname: string,
  accept: string | undefined,
): Promise<void> {
  const reader = response.body?.getReader();
  let first: ReadableStreamReadResult<Uint8Array> | undefined;
  if (reader !== undefined) {
    try {
      first = await reader.read();
    } catch (error) {
      const fallback = devErrorResponse(devErrorInfo("Page error", error, pathname), accept);
      await sendResponse(res, fallback, pathname, accept);
      return;
    }
  }
  const headers: Record<string, string> = {};
  for (const [name, value] of response.headers) {
    headers[name] = value;
  }
  const setCookies = response.headers.getSetCookie();
  res.writeHead(response.status, {
    ...headers,
    ...(setCookies.length > 0 ? { "set-cookie": setCookies } : {}),
  });
  if (reader === undefined || first === undefined) {
    res.end();
    return;
  }
  try {
    let step = first;
    while (!step.done) {
      res.write(step.value);
      step = await reader.read();
    }
  } catch {
    res.end();
  }
  res.end();
}

export function injectDevScripts(response: Response): Response {
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("text/html") || response.body === null) {
    return response;
  }
  const policy = response.headers.get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/u.exec(policy)?.[1];
  const nonceAttr = nonce === undefined ? "" : ` nonce="${nonce}"`;
  const scripts = `<script type="module" src="/@vite/client"${nonceAttr}></script><script${nonceAttr}>new EventSource('/__kamski/reload').onmessage=()=>location.reload()</script>`;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffered = "";
  let injected = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller: ReadableStreamDefaultController<Uint8Array>): Promise<void> {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          buffered += decoder.decode();
          const final = injected ? buffered : buffered.replace("</body>", `${scripts}</body>`);
          if (final !== "") {
            controller.enqueue(encoder.encode(final));
          }
          controller.close();
          return;
        }
        buffered += decoder.decode(value, { stream: true });
        if (!injected && buffered.includes("</body>")) {
          buffered = buffered.replace("</body>", `${scripts}</body>`);
          injected = true;
        }
        const keep = injected ? 0 : Math.min(buffered.length, 16);
        const emit = buffered.slice(0, buffered.length - keep);
        buffered = buffered.slice(buffered.length - keep);
        if (emit !== "") {
          controller.enqueue(encoder.encode(emit));
          return;
        }
      }
    },
  });
  return new Response(stream, { headers: response.headers, status: response.status });
}
