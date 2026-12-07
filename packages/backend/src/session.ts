/**
 * セッションの部品：署名付き Cookie とセッション保存の受け皿。
 *
 * フレームワークが用意するのは「セッションという仕組みの部品」
 * までであり、認証方式そのもの（パスワードの照合、外部 IdP との
 * 連携）は利用側の仕事である。ここにあるのは：
 *
 * - 署名付き Cookie の発行と検証（HMAC-SHA256、WebCrypto）。
 *   Cookie にはセッション id とその署名だけが入り、データ本体は
 *   保存側（SessionStore）に置く。署名のない・壊れた Cookie は
 *   「セッションなし」として扱う（fail-closed）。
 * - SessionStore のインターフェースとメモリ実装。実保存先
 *   （SQLite 等）はこのインターフェースで差し替える。
 * - セッションを requirement として合成する形。エンドポイントは
 *   auth: { requires: [manager.sessionRequirement()] } と宣言し、
 *   解決値としてセッションを受け取る。
 * - CSRF 対策も requirement である。セッション id から導いた
 *   トークンを x-csrf-token ヘッダで照合する。Cookie セッションを
 *   使う変更系エンドポイントが明示的に宣言するものであり、
 *   dispatcher の処理順序には手を入れない。
 */
import { json, requirement, type Requirement } from "./endpoints/endpoint.ts";

/** セッション保存の受け皿。データは不透明な値として出し入れする。 */
export interface SessionStore<T> {
  get(id: string): Promise<T | undefined>;
  set(id: string, data: T): Promise<void>;
  delete(id: string): Promise<void>;
}

/** メモリ上の SessionStore。プロセスをまたがない仮の保存先である。 */
export function createMemorySessionStore<T>(): SessionStore<T> {
  const sessions = new Map<string, T>();
  return {
    delete: async (id: string): Promise<void> => {
      sessions.delete(id);
    },
    get: async (id: string): Promise<T | undefined> => sessions.get(id),
    set: async (id: string, data: T): Promise<void> => {
      sessions.set(id, data);
    },
  };
}

/** 解決済みのセッション。id は Cookie と保存側を結ぶ鍵である。 */
export interface Session<T> {
  id: string;
  data: T;
}

export interface SessionManagerOptions<T> {
  store: SessionStore<T>;
  /** 署名の鍵。空文字列は受け付けない。利用側が秘密として管理する。 */
  secret: string;
  /** Cookie の名前。既定は "kamski_session"。 */
  cookieName?: string;
  /** Cookie の Max-Age（秒）。保存側の寿命とは独立（ここでは付けない）。 */
  ttlSeconds?: number;
  /** Cookie に Secure を付けるか。既定は付けない（開発の http を妨げない）。 */
  secure?: boolean;
}

export interface SessionManager<T> {
  /** セッションを作り、保存して、Set-Cookie の値を返す。 */
  createSession(data: T): Promise<{ session: Session<T>; setCookie: string }>;
  /** リクエストの Cookie からセッションを読む。なければ null。 */
  readSession(request: Request): Promise<Session<T> | null>;
  /** 保存側のデータを差し替える（ログイン後の情報更新など）。 */
  updateSession(id: string, data: T): Promise<void>;
  /** セッションを消し、失効用の Set-Cookie の値を返す。 */
  destroySession(request: Request): Promise<{ setCookie: string }>;
  /** CSRF トークンを発行する（セッション id から導く）。 */
  issueCsrfToken(sessionId: string): Promise<string>;
  /** セッション必須の requirement。なければ 401 を返す。 */
  sessionRequirement(): Requirement<Session<T>, unknown>;
  /** CSRF 照合の requirement。セッション必須で、トークンが合わなければ 403。 */
  csrfRequirement(): Requirement<true, unknown>;
}

const DEFAULT_COOKIE_NAME = "kamski_session";

/** 署名キャッシュの上限件数。超えたら丸ごと空にする（下記の sign を参照）。 */
const SIGN_CACHE_LIMIT = 1024;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

const textEncoder = new TextEncoder();

/**
 * 長さと内容の両方を、早期終了せずに比べる（署名とトークンの
 * 照合用）。バイト列として比べ、長さが違う場合は足りない側が
 * undefined として差に数えられる。
 */
function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = textEncoder.encode(a),
    bBytes = textEncoder.encode(b);
  let diff = aBytes.length === bBytes.length ? 0 : 1;
  const length = Math.max(aBytes.length, bBytes.length);
  for (let i = 0; i < length; i += 1) {
    diff += aBytes[i] === bBytes[i] ? 0 : 1;
  }
  return diff === 0;
}

/** Cookie ヘッダを名前→値の対応にする。形の壊れた断片は読み飛ばす。 */
export function parseCookies(request: Request): Map<string, string> {
  const header = request.headers.get("cookie"),
    cookies = new Map<string, string>();
  if (header === null) {
    return cookies;
  }
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq !== -1) {
      const name = part.slice(0, eq).trim();
      if (name !== "") {
        cookies.set(name, part.slice(eq + 1).trim());
      }
    }
  }
  return cookies;
}

function serializeCookie(
  name: string,
  value: string,
  options: { maxAge: number | undefined; secure: boolean },
): string {
  const parts = [`${name}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax"];
  if (options.maxAge !== undefined) {
    parts.push(`Max-Age=${options.maxAge}`);
  }
  if (options.secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export function createSessionManager<T>(options: SessionManagerOptions<T>): SessionManager<T> {
  if (options.secret.length === 0) {
    throw new TypeError("session secret must not be empty");
  }
  const { store } = options,
    cookieName = options.cookieName ?? DEFAULT_COOKIE_NAME,
    secure = options.secure ?? false,
    // 鍵の取り込みは生成時に一度だけ始める（署名のたびの仕事にしない）。
    keyPromise = crypto.subtle.importKey(
      "raw",
      textEncoder.encode(options.secret),
      { hash: "SHA-256", name: "HMAC" },
      false,
      ["sign"],
    );
  // 署名は (鍵, ペイロード) の決定的な関数であり、同じペイロードに
  // 対する結果はマネージャの寿命の間は変わらない。検証（セッション id
  // への署名）と CSRF トークンの導出は、同じセッションへの
  // 要求のたびに同じペイロードを署名するため、結果をマネージャ単位で
  // 覚えて WebCrypto の往復（実測で要求あたりの下限になっていた）を
  // 省く。覚えるのは署名の文字列だけであり、保存側の読み取りは
  // 従来通り毎回行う（データの鮮度は落とさない）。件数には上限を
  // 設け、上限を超えたら丸ごと空にする（値は決定的なので、消えても
  // 再計算で同じ結果になる）。署名の比較自体は従来通り timingSafeEqual
  // で行い、キャッシュの有無で比較の方法は変えない。
  const signCache = new Map<string, string>();
  const sign = async (payload: string): Promise<string> => {
    const cached = signCache.get(payload);
    if (cached !== undefined) {
      return cached;
    }
    const key = await keyPromise,
      signature = await crypto.subtle.sign("HMAC", key, textEncoder.encode(payload)),
      result = bytesToBase64Url(new Uint8Array(signature));
    if (signCache.size >= SIGN_CACHE_LIMIT) {
      signCache.clear();
    }
    signCache.set(payload, result);
    return result;
  };
  // 同一リクエストに対する署名検証は一度だけにする。ここで覚えるのは
  // 「この Cookie の署名が正しいか」という、リクエストの間は変わらない
  // 事実だけであり、保存側の読み取りは毎回行う（データの鮮度は落とさない）。
  // セッションと CSRF のように requirement が重なる構成では、素朴には
  // 署名検証（WebCrypto の HMAC）が要求のたびに繰り返されてしまう。
  const verifiedIds = new WeakMap<Request, Promise<string | null>>();
  const verifiedSessionId = async (request: Request): Promise<string | null> => {
    let pending = verifiedIds.get(request);
    if (pending === undefined) {
      pending = verifySessionId(request);
      verifiedIds.set(request, pending);
    }
    return pending;
  };
  const verifySessionId = async (request: Request): Promise<string | null> => {
    const value = parseCookies(request).get(cookieName);
    if (value === undefined) {
      return null;
    }
    const dot = value.lastIndexOf(".");
    if (dot === -1) {
      return null;
    }
    const id = value.slice(0, dot),
      expected = await sign(id);
    return timingSafeEqual(value.slice(dot + 1), expected) ? id : null;
  };
  const readSession = async (request: Request): Promise<Session<T> | null> => {
    const id = await verifiedSessionId(request);
    if (id === null) {
      return null;
    }
    const data = await store.get(id);
    return data === undefined ? null : { data, id };
  };
  const issueCsrfToken = async (sessionId: string): Promise<string> => {
    const token = await sign(`csrf:${sessionId}`);
    return token;
  };
  return {
    createSession: async (data: T): Promise<{ session: Session<T>; setCookie: string }> => {
      const id = crypto.randomUUID(),
        signature = await sign(id);
      await store.set(id, data);
      return {
        session: { data, id },
        setCookie: serializeCookie(cookieName, `${id}.${signature}`, {
          maxAge: options.ttlSeconds,
          secure,
        }),
      };
    },
    csrfRequirement: (): Requirement<true, unknown> =>
      requirement<true, unknown>("csrf", async (request) => {
        const session = await readSession(request);
        if (session === null) {
          return { ok: false, response: json(401, { error: "unauthorized" }) };
        }
        const token = request.headers.get("x-csrf-token"),
          expected = await issueCsrfToken(session.id);
        if (token === null || !timingSafeEqual(token, expected)) {
          return { ok: false, response: json(403, { error: "csrf_failed" }) };
        }
        return { ok: true, value: true as const };
      }),
    destroySession: async (request: Request): Promise<{ setCookie: string }> => {
      const id = await verifiedSessionId(request);
      if (id !== null) {
        await store.delete(id);
      }
      return { setCookie: serializeCookie(cookieName, "", { maxAge: 0, secure }) };
    },
    issueCsrfToken,
    readSession,
    sessionRequirement: (): Requirement<Session<T>, unknown> =>
      requirement<Session<T>, unknown>("session", async (request) => {
        const session = await readSession(request);
        return session === null
          ? { ok: false, response: json(401, { error: "unauthorized" }) }
          : { ok: true, value: session };
      }),
    updateSession: async (id: string, data: T): Promise<void> => {
      await store.set(id, data);
    },
  };
}
