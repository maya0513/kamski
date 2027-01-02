import { drainAfterBestEffort, setClientIp } from "@kamski-js/core";
import type { CachedPage, PageCacheStore } from "@kamski-js/stores";
import type { ApiClientOptions } from "./client/api-client.ts";
import type { ApiEventSource } from "./client/api-subscribe.ts";
import type { ApiWebSocket } from "./client/api-socket.ts";
import { DEFAULT_CSRF_COOKIE } from "./client/csrf-cookie.ts";
import type { KamskiConfig } from "./config.ts";
import {
  createRuntimeApp,
  createRuntimeHandler,
  type RuntimeEntry,
  type StaticResolver,
} from "./routing/runtime.ts";

export interface TestInstanceOptions {
  bindings?: Record<string, unknown> | undefined;
  env?: Record<string, string | undefined> | undefined;
  now?: (() => number) | undefined;
  production?: boolean | undefined;
}

export interface TestInstanceState<Ctx> {
  clientEnv: Record<string, unknown>;
  ctx: Ctx;
  pageCacheStore: PageCacheStore;
}

export interface TestEntry<Ctx> extends RuntimeEntry {
  createTestInstance(options: TestInstanceOptions): Promise<TestInstanceState<Ctx>>;
}

export interface TestAppOptions extends TestInstanceOptions {
  baseUrl?: string | undefined;
  clientIp?: string | undefined;
}

export interface TestApp<Client, Ctx> {
  clearCookies(): void;
  client: Client;
  clientEnv: Record<string, unknown>;
  cookieHeader(): string;
  cookieValue(name: string): string | undefined;
  ctx: Ctx;
  drainAfter(timeoutMs?: number): Promise<void>;
  drainJobs(): Promise<void>;
  fetch(input: string, init?: RequestInit): Promise<Response>;
  pageCacheStore: PageCacheStore;
  request(input: string, init?: RequestInit): Promise<Response>;
  setCookie(setCookie: string): void;
}

export interface TestAppDeclaration<Client, Ctx> {
  config: KamskiConfig;
  createClient(options: ApiClientOptions): Client;
  csrfCookieName?: string | undefined;
  entry: TestEntry<Ctx>;
  hasError: boolean;
  hasNotfound: boolean;
  pages: readonly string[];
  staticResolver?: StaticResolver | undefined;
}

interface CookieJar {
  apply(setCookie: string): void;
  clear(): void;
  header(): string;
  value(name: string): string | undefined;
}

type TestRequest = (input: string, init?: RequestInit) => Promise<Response>;

function cookieExpired(attributes: string[]): boolean {
  return attributes.some(
    (attribute) =>
      attribute === "max-age=0" ||
      (attribute.startsWith("expires=") &&
        Date.parse(attribute.slice("expires=".length)) <= Date.now()),
  );
}

function createCookieJar(): CookieJar {
  const jar = new Map<string, string>();
  return {
    apply(setCookie: string): void {
      const parts = setCookie.split(";");
      const [firstPart = ""] = parts;
      const pair = firstPart.trim();
      const equals = pair.indexOf("=");
      if (equals === -1) {
        jar.delete(pair);
        return;
      }
      const name = pair.slice(0, equals).trim();
      const value = pair.slice(equals + 1).trim();
      const attributes = parts.slice(1).map((part) => part.trim().toLowerCase());
      if (value === "" || cookieExpired(attributes)) {
        jar.delete(name);
      } else {
        jar.set(name, value);
      }
    },
    clear(): void {
      jar.clear();
    },
    header(): string {
      return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
    },
    value(name: string): string | undefined {
      return jar.get(name);
    },
  };
}

export async function createTestApp<Client, Ctx>(
  declaration: TestAppDeclaration<Client, Ctx>,
  options: TestAppOptions = {},
): Promise<TestApp<Client, Ctx>> {
  const state = await declaration.entry.createTestInstance(options);
  const baseUrl = options.baseUrl ?? "http://localhost";
  const jar = createCookieJar();
  const app = createRuntimeApp({
    config: declaration.config,
    entry: declaration.entry,
    hasError: declaration.hasError,
    hasNotfound: declaration.hasNotfound,
    pages: declaration.pages,
  });
  const handler = createRuntimeHandler(app, declaration.staticResolver ?? ((): null => null));
  const request: TestRequest = async (input, init = {}) => {
    const headers = new Headers(init.headers);
    if (!headers.has("cookie") && jar.header() !== "") {
      headers.set("cookie", jar.header());
    }
    const outgoing = new Request(new URL(input, baseUrl), { ...init, headers });
    if (options.clientIp !== undefined) {
      setClientIp(outgoing, options.clientIp);
    }
    const response = await handler(outgoing);
    for (const setCookie of response.headers.getSetCookie()) {
      jar.apply(setCookie);
    }
    return response;
  };
  const csrfCookieName = declaration.csrfCookieName ?? DEFAULT_CSRF_COOKIE;
  const client = declaration.createClient({
    // No baseUrl: the generated client then builds relative URLs, which
    // request() resolves against baseUrl, and treats the app as
    // same-origin so it sends the CSRF token from the cookie jar. An
    // absolute baseUrl reads as cross-origin outside a document and the
    // client would withhold the token from every mutation.
    csrfCookieName,
    csrfToken: (): string | undefined => jar.value(csrfCookieName),
    eventSource: (url: string): ApiEventSource => createTestEventSource(url, request),
    fetch: request,
    webSocket: (url: string): ApiWebSocket =>
      createTestWebSocket({ baseUrl, entry: declaration.entry, jar, options, url }),
  });
  return {
    clearCookies(): void {
      jar.clear();
    },
    client,
    clientEnv: state.clientEnv,
    cookieHeader: (): string => jar.header(),
    cookieValue: (name: string): string | undefined => jar.value(name),
    ctx: state.ctx,
    drainAfter: drainAfterBestEffort,
    drainJobs: async (): Promise<void> => {
      await declaration.entry.drainJobs?.();
    },
    fetch: request,
    pageCacheStore: state.pageCacheStore,
    request,
    setCookie(setCookie: string): void {
      jar.apply(setCookie);
    },
  };
}

function parseEventBlock(block: string): { data: string; type: string } | null {
  let type = "message";
  const data: string[] = [];
  for (const line of block.split("\n")) {
    if (line.startsWith("event:")) {
      type = line.slice("event:".length).trim();
    } else if (line.startsWith("data:")) {
      data.push(line.slice("data:".length).trimStart());
    }
  }
  return data.length === 0 ? null : { data: data.join("\n"), type };
}

function createTestEventSource(url: string, request: TestRequest): ApiEventSource {
  const listeners = new Map<string, Set<(event: MessageEvent<string>) => void>>();
  let closed = false;
  const emit = (type: string, data: string): void => {
    for (const listener of listeners.get(type) ?? []) {
      listener(new MessageEvent(type, { data }));
    }
  };
  const pump = async (): Promise<void> => {
    const response = await request(url, { headers: { accept: "text/event-stream" } });
    if (!response.ok || response.body === null) {
      emit("error", "");
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    const readNext = async (): Promise<void> => {
      const chunk = await reader.read();
      if (chunk.done || closed) {
        return;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const parsed = parseEventBlock(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        if (parsed !== null) {
          emit(parsed.type, parsed.data);
        }
        boundary = buffer.indexOf("\n\n");
      }
      await readNext();
    };
    await readNext();
  };
  pump().catch(() => {
    emit("error", "");
  });
  return {
    addEventListener(type, listener): void {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    close(): void {
      closed = true;
      listeners.clear();
    },
    removeEventListener(type, listener): void {
      listeners.get(type)?.delete(listener);
    },
  };
}

interface TestWebSocketArgs<Ctx> {
  baseUrl: string;
  entry: TestEntry<Ctx>;
  jar: CookieJar;
  options: TestAppOptions;
  url: string;
}

function createTestWebSocket<Ctx>(args: TestWebSocketArgs<Ctx>): ApiWebSocket {
  const listeners = new Map<string, Set<(event: { data?: unknown }) => void>>();
  const emit = (type: string, data?: unknown): void => {
    for (const listener of listeners.get(type) ?? []) {
      listener({ data });
    }
  };
  const queued: string[] = [];
  const closeListeners: (() => void)[] = [];
  let serverSend: ((text: string) => void) | null = null;
  let closed = false;
  const transport = {
    close(): void {
      if (!closed) {
        closed = true;
        emit("close");
      }
    },
    onClose: (listener: () => void): void => {
      closeListeners.push(listener);
    },
    onMessage: (listener: (text: string) => void): void => {
      serverSend = listener;
      for (const text of queued.splice(0)) {
        listener(text);
      }
    },
    send(text: string): void {
      emit("message", text);
    },
  };
  const connect = async (): Promise<void> => {
    const httpUrl = args.url.replace(/^ws/u, "http");
    const headers = new Headers();
    if (args.jar.header() !== "") {
      headers.set("cookie", args.jar.header());
    }
    const outgoing = new Request(new URL(httpUrl, args.baseUrl), { headers });
    if (args.options.clientIp !== undefined) {
      setClientIp(outgoing, args.options.clientIp);
    }
    const result = await args.entry.executeSocket?.(outgoing, transport);
    if (result === null || result === undefined || result === false) {
      emit("error", new Error(`no socket endpoint matched ${args.url}`));
      transport.close();
      return;
    }
    if (typeof result === "object" && "setCookies" in result) {
      for (const setCookie of result.setCookies) {
        args.jar.apply(setCookie);
      }
    }
    if (typeof result === "object" && "response" in result) {
      emit("error", new Error(`socket upgrade was rejected with ${result.response.status}`));
      transport.close();
    }
  };
  connect().catch((error: unknown) => {
    emit("error", error);
    transport.close();
  });
  return {
    addEventListener(type, listener): void {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    },
    close(): void {
      if (!closed) {
        closed = true;
        for (const listener of closeListeners) {
          listener();
        }
        emit("close");
      }
    },
    send: (text: string): void => {
      if (serverSend === null) {
        queued.push(text);
      } else {
        serverSend(text);
      }
    },
  };
}

export function createTestPageCacheStore(base: PageCacheStore, now: () => number): PageCacheStore {
  const expiries = new Map<string, number>();
  const get = async (key: string): Promise<CachedPage | undefined> => {
    const expiresAt = expiries.get(key);
    if (expiresAt !== undefined && expiresAt <= now()) {
      expiries.delete(key);
      return undefined;
    }
    const page = await base.get(key);
    return page;
  };
  const store: PageCacheStore = {
    get,
    async invalidateTags(tags: readonly string[]): Promise<void> {
      await base.invalidateTags(tags);
    },
    scope: base.scope,
    set: async (key, value, options): Promise<void> => {
      expiries.set(key, now() + options.ttlMs);
      await base.set(key, value, options);
    },
  };
  const { tagGenerations } = base;
  if (tagGenerations !== undefined) {
    store.tagGenerations = async (tags: readonly string[]): Promise<number[]> => {
      const generations = await tagGenerations(tags);
      return generations;
    };
  }
  return store;
}
