import { v, type Infer, type Schema } from "@kamski-js/validation";
import { assertAuthStateTtl, randomToken } from "./auth-state.ts";
import { assertAuthStateStore, type AuthStateStore } from "@kamski-js/stores";
import {
  defineEndpoint,
  json,
  withResponse,
  type Endpoint,
  type InputSpec,
  type InputOf,
  type RateLimitDeclaration,
  type Requirement,
} from "@kamski-js/backend";
import {
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
  type PasskeyCredential,
  type PasskeyPolicy,
} from "./passkey.ts";
import { assertRateLimitsOption } from "./rate-limit-options.ts";
import type { SessionManager } from "./session.ts";

export interface PasskeyChallenge {
  kind: "authenticate" | "register";
  userId: string | null;
}

export interface PasskeyUser {
  displayName: string;
  id: string;
  name: string;
}

export type PasskeyEndpointsPolicy = PasskeyPolicy & { rpName: string };

export interface PasskeyEndpointsOptions<Ctx, Principal, SessionData, Output, AuthValue> {
  challengeStore: AuthStateStore<PasskeyChallenge>;
  csrfRequirement?: Requirement<unknown, unknown>;
  challengeTtlSeconds?: number;
  credentialById(
    id: string,
    ctx: Readonly<Ctx>,
  ): Promise<{ credential: PasskeyCredential; principal: Principal } | null>;
  credentialsOf(userId: string, ctx: Readonly<Ctx>): Promise<readonly PasskeyCredential[]>;
  excludeCredentialsOf?(auth: AuthValue, ctx: Readonly<Ctx>): Promise<readonly PasskeyCredential[]>;
  onSignCount?(id: string, signCount: number, ctx: Readonly<Ctx>): Promise<void> | void;
  output: Schema<Output>;
  pathPrefix?: string;
  policy: PasskeyEndpointsPolicy | ((ctx: Readonly<Ctx>) => PasskeyEndpointsPolicy);
  present(principal: Principal): Output;
  rateLimits?: readonly RateLimitDeclaration<PasskeyAuthenticateVerifyInputSpec, Ctx>[] | undefined;
  register(
    auth: AuthValue,
    credential: PasskeyCredential,
    ctx: Readonly<Ctx>,
  ): Promise<void> | void;
  requirement: Requirement<AuthValue, unknown>;
  session(principal: Principal): SessionData;
  sessions: SessionManager<SessionData>;
  timeoutMs?: number;
  user(auth: AuthValue, ctx: Readonly<Ctx>): Promise<PasskeyUser> | PasskeyUser;
}

export interface PasskeyEndpoints<Output> {
  authenticateOptions: Endpoint<
    PasskeyAuthenticateOptionsInputSpec,
    Infer<typeof authenticateOptionsOutput>
  >;
  authenticateVerify: Endpoint<PasskeyAuthenticateVerifyInputSpec, Output>;
  registerOptions: Endpoint<InputSpec, Infer<typeof registerOptionsOutput>>;
  registerVerify: Endpoint<PasskeyRegisterVerifyInputSpec, Infer<typeof registerVerifyOutput>>;
}

const credentialDescriptor = v.object({ id: v.string(), type: v.literal("public-key") });
const failedSchema = v.object({ error: v.literal("passkey_failed") });
const userVerificationSchema = v.union([v.literal("preferred"), v.literal("required")]);
const registerOptionsOutput = v.object({
  attestation: v.literal("none"),
  authenticatorSelection: v.object({
    residentKey: v.literal("preferred"),
    userVerification: userVerificationSchema,
  }),
  challenge: v.string(),
  excludeCredentials: v.array(credentialDescriptor),
  pubKeyCredParams: v.array(v.object({ alg: v.number(), type: v.literal("public-key") })),
  rp: v.object({ id: v.string(), name: v.string() }),
  timeout: v.number(),
  user: v.object({ displayName: v.string(), id: v.string(), name: v.string() }),
});
const registerVerifyInput = {
  body: v.object({
    challenge: v.string({ minLength: 1 }),
    id: v.string({ minLength: 1 }),
    response: v.object({
      attestationObject: v.string({ minLength: 1 }),
      clientDataJSON: v.string({ minLength: 1 }),
    }),
  }),
};
const authenticateOptionsOutput = v.object({
  allowCredentials: v.array(credentialDescriptor),
  challenge: v.string(),
  rpId: v.string(),
  timeout: v.number(),
  userVerification: userVerificationSchema,
});
const authenticateVerifyInput = {
  body: v.object({
    challenge: v.string({ minLength: 1 }),
    id: v.string({ minLength: 1 }),
    response: v.object({
      authenticatorData: v.string({ minLength: 1 }),
      clientDataJSON: v.string({ minLength: 1 }),
      signature: v.string({ minLength: 1 }),
      userHandle: v.optional(v.union([v.string(), v.null()])),
    }),
  }),
};

const authenticateOptionsInput = {
  body: v.object({ userId: v.optional(v.string()) }),
};
const registerVerifyOutput = v.object({ id: v.string(), ok: v.literal(true) });

export type PasskeyAuthenticateOptionsInputSpec = typeof authenticateOptionsInput;
export type PasskeyAuthenticateVerifyInputSpec = typeof authenticateVerifyInput;
export type PasskeyRegisterVerifyInputSpec = typeof registerVerifyInput;

function policyOriginUrl(origin: string): URL {
  try {
    return new URL(origin);
  } catch {
    throw new TypeError(`passkey policy origin ${JSON.stringify(origin)} must be an absolute URL`);
  }
}

function assertPolicyOrigin(origin: string): void {
  const url = policyOriginUrl(origin);
  const loopback =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new TypeError(
      `passkey policy origin ${JSON.stringify(origin)} must use https, or http on a loopback host`,
    );
  }
  if (url.origin !== origin) {
    throw new TypeError(
      `passkey policy origin ${JSON.stringify(origin)} must be a serialized origin without a path, query, or fragment`,
    );
  }
}

function assertPolicy(policy: PasskeyEndpointsPolicy): void {
  if (policy.rpId.trim() === "" || policy.rpName.trim() === "") {
    throw new TypeError("passkey policy rpId and rpName must be non-empty strings");
  }
  if (
    policy.requireUserVerification !== undefined &&
    typeof policy.requireUserVerification !== "boolean"
  ) {
    throw new TypeError("passkey policy requireUserVerification must be a boolean");
  }
  if (policy.origins.length === 0) {
    throw new TypeError("passkey policy origins must list at least one origin");
  }
  for (const origin of policy.origins) {
    assertPolicyOrigin(origin);
  }
}

function userVerificationOf(policy: PasskeyEndpointsPolicy): "preferred" | "required" {
  return policy.requireUserVerification === true ? "required" : "preferred";
}

function descriptors(
  credentials: readonly PasskeyCredential[],
): { id: string; type: "public-key" }[] {
  return credentials.map((credential) => ({ id: credential.id, type: "public-key" as const }));
}

async function issuePasskeyChallenge(
  store: AuthStateStore<PasskeyChallenge>,
  ttlSeconds: number,
  challenge: PasskeyChallenge,
): Promise<string> {
  const value = randomToken();
  await store.put(value, challenge, ttlSeconds);
  return value;
}

async function takePasskeyChallenge(
  store: AuthStateStore<PasskeyChallenge>,
  value: string,
  kind: PasskeyChallenge["kind"],
): Promise<PasskeyChallenge | null> {
  const stored = await store.take(value);
  return stored?.kind === kind ? stored : null;
}

export function definePasskeyEndpoints<Ctx, Principal, SessionData, Output, AuthValue>(
  options: PasskeyEndpointsOptions<Ctx, Principal, SessionData, Output, AuthValue>,
): PasskeyEndpoints<Output> {
  const prefix = options.pathPrefix ?? "/api/auth/passkey",
    challengeTtlSeconds = options.challengeTtlSeconds ?? 300,
    timeoutMs = options.timeoutMs ?? 60_000;
  assertRateLimitsOption(options, "passkey endpoints");
  assertAuthStateStore(options.challengeStore, "passkey endpoints challengeStore");
  assertAuthStateTtl("passkey challengeTtlSeconds", challengeTtlSeconds);
  if (typeof options.policy !== "function") {
    assertPolicy(options.policy);
  }
  const policyOf = (ctx: Readonly<Ctx>): PasskeyEndpointsPolicy => {
    const policy = typeof options.policy === "function" ? options.policy(ctx) : options.policy;
    assertPolicy(policy);
    return policy;
  };
  const registerAuth: {
    requires:
      | [Requirement<AuthValue, unknown>]
      | [Requirement<AuthValue, unknown>, Requirement<unknown, unknown>];
  } = {
    requires:
      options.csrfRequirement === undefined
        ? [options.requirement]
        : [options.requirement, options.csrfRequirement],
  };
  const issueChallenge = (challenge: PasskeyChallenge): Promise<string> =>
    issuePasskeyChallenge(options.challengeStore, challengeTtlSeconds, challenge);
  const takeChallenge = (
    value: string,
    kind: PasskeyChallenge["kind"],
  ): Promise<PasskeyChallenge | null> => takePasskeyChallenge(options.challengeStore, value, kind);
  const registerOptions = defineEndpoint(
    {
      auth: registerAuth,
      method: "POST" as const,
      output: registerOptionsOutput,
      path: `${prefix}/register/options`,
    },
    async (_input, ctx: Readonly<Ctx>, [auth]) => {
      const policy = policyOf(ctx),
        user = await options.user(auth, ctx),
        excluded = (await options.excludeCredentialsOf?.(auth, ctx)) ?? [];
      return {
        attestation: "none" as const,
        authenticatorSelection: {
          residentKey: "preferred" as const,
          userVerification: userVerificationOf(policy),
        },
        challenge: await issueChallenge({ kind: "register", userId: user.id }),
        excludeCredentials: descriptors(excluded),
        pubKeyCredParams: [
          { alg: -7, type: "public-key" as const },
          { alg: -257, type: "public-key" as const },
        ],
        rp: { id: policy.rpId, name: policy.rpName },
        timeout: timeoutMs,
        user,
      };
    },
  );
  const registerVerify = defineEndpoint(
    {
      auth: registerAuth,
      errors: { 400: failedSchema },
      input: registerVerifyInput,
      method: "POST" as const,
      output: registerVerifyOutput,
      path: `${prefix}/register/verify`,
    },
    async (input, ctx: Readonly<Ctx>, [auth]) => {
      const policy = policyOf(ctx),
        stored = await takeChallenge(input.body.challenge, "register"),
        user = await options.user(auth, ctx);
      if (stored === null || stored.userId !== user.id) {
        return json(400, { error: "passkey_failed" });
      }
      try {
        const credential = await verifyPasskeyRegistration({
          challenge: input.body.challenge,
          policy,
          response: {
            attestationObject: input.body.response.attestationObject,
            clientDataJSON: input.body.response.clientDataJSON,
            id: input.body.id,
          },
        });
        await options.register(auth, credential, ctx);
        return { id: credential.id, ok: true as const };
      } catch {
        return json(400, { error: "passkey_failed" });
      }
    },
  );
  const authenticate = authenticatePasskeyEndpoints(options, {
    issueChallenge,
    policyOf,
    prefix,
    takeChallenge,
    timeoutMs,
  });
  return { ...authenticate, registerOptions, registerVerify };
}

interface PasskeyShared<Ctx> {
  issueChallenge(challenge: PasskeyChallenge): Promise<string>;
  policyOf(ctx: Readonly<Ctx>): PasskeyEndpointsPolicy;
  prefix: string;
  takeChallenge(value: string, kind: PasskeyChallenge["kind"]): Promise<PasskeyChallenge | null>;
  timeoutMs: number;
}

function authenticatePasskeyEndpoints<Ctx, Principal, SessionData, Output, AuthValue>(
  options: PasskeyEndpointsOptions<Ctx, Principal, SessionData, Output, AuthValue>,
  shared: PasskeyShared<Ctx>,
): Pick<PasskeyEndpoints<Output>, "authenticateOptions" | "authenticateVerify"> {
  const { prefix, timeoutMs } = shared;
  const authenticateOptions = defineEndpoint(
    {
      auth: "public" as const,
      input: authenticateOptionsInput,
      method: "POST" as const,
      output: authenticateOptionsOutput,
      path: `${prefix}/authenticate/options`,
    },
    async (input, ctx: Readonly<Ctx>) => {
      const policy = shared.policyOf(ctx),
        credentials =
          input.body.userId === undefined
            ? []
            : await options.credentialsOf(input.body.userId, ctx);
      return {
        allowCredentials: descriptors(credentials),
        challenge: await shared.issueChallenge({ kind: "authenticate", userId: null }),
        rpId: policy.rpId,
        timeout: timeoutMs,
        userVerification: userVerificationOf(policy),
      };
    },
  );
  const verifyDeclaration = {
      auth: "public" as const,
      errors: { 400: failedSchema },
      input: authenticateVerifyInput,
      method: "POST" as const,
      output: options.output,
      path: `${prefix}/authenticate/verify`,
    },
    verifyHandler = async (
      input: InputOf<PasskeyAuthenticateVerifyInputSpec>,
      ctx: Readonly<Ctx>,
    ): Promise<Output | Response | ReturnType<typeof withResponse<Output>>> => {
      const policy = shared.policyOf(ctx),
        stored = await shared.takeChallenge(input.body.challenge, "authenticate");
      if (stored === null) {
        return json(400, { error: "passkey_failed" });
      }
      const found = await options.credentialById(input.body.id, ctx);
      if (found === null) {
        return json(400, { error: "passkey_failed" });
      }
      try {
        const { signCount } = await verifyPasskeyAssertion({
          challenge: input.body.challenge,
          credential: found.credential,
          policy,
          response: {
            authenticatorData: input.body.response.authenticatorData,
            clientDataJSON: input.body.response.clientDataJSON,
            id: input.body.id,
            signature: input.body.response.signature,
            userHandle: input.body.response.userHandle ?? null,
          },
        });
        await options.onSignCount?.(input.body.id, signCount, ctx);
      } catch {
        return json(400, { error: "passkey_failed" });
      }
      const { csrfSetCookie, setCookie } = await options.sessions.createSession(
        options.session(found.principal),
      );
      return withResponse(options.present(found.principal), {
        setCookie: [setCookie, csrfSetCookie],
      });
    },
    authenticateVerify =
      options.rateLimits === undefined
        ? defineEndpoint(verifyDeclaration, verifyHandler)
        : defineEndpoint({ ...verifyDeclaration, rateLimits: options.rateLimits }, verifyHandler);
  return { authenticateOptions, authenticateVerify };
}
