import { v, type Schema } from "@kamski-js/validation";
import { randomToken } from "./auth-state.ts";
import type { AuthStateStore } from "@kamski-js/stores";
import {
  defineEndpoint,
  json,
  withResponse,
  type Endpoint,
  type Requirement,
} from "./endpoints/endpoint.ts";
import {
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
  type PasskeyCredential,
  type PasskeyPolicy,
} from "./passkey.ts";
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
  policy: PasskeyPolicy & { rpName: string };
  present(principal: Principal): Output;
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

export interface PasskeyEndpoints {
  authenticateOptions: Endpoint;
  authenticateVerify: Endpoint;
  registerOptions: Endpoint;
  registerVerify: Endpoint;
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
): PasskeyEndpoints {
  const prefix = options.pathPrefix ?? "/api/auth/passkey",
    challengeTtlSeconds = options.challengeTtlSeconds ?? 300,
    timeoutMs = options.timeoutMs ?? 60_000,
    userVerification: "preferred" | "required" =
      options.policy.requireUserVerification === true ? "required" : "preferred";
  if (
    !Number.isInteger(challengeTtlSeconds) ||
    challengeTtlSeconds < 60 ||
    challengeTtlSeconds > 3600
  ) {
    throw new TypeError("passkey challengeTtlSeconds must be an integer from 60 to 3600");
  }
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
      const user = await options.user(auth, ctx),
        excluded = (await options.excludeCredentialsOf?.(auth, ctx)) ?? [];
      return {
        attestation: "none" as const,
        authenticatorSelection: {
          residentKey: "preferred" as const,
          userVerification,
        },
        challenge: await issueChallenge({ kind: "register", userId: user.id }),
        excludeCredentials: descriptors(excluded),
        pubKeyCredParams: [
          { alg: -7, type: "public-key" as const },
          { alg: -257, type: "public-key" as const },
        ],
        rp: { id: options.policy.rpId, name: options.policy.rpName },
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
      output: v.object({ id: v.string(), ok: v.literal(true) }),
      path: `${prefix}/register/verify`,
    },
    async (input, ctx: Readonly<Ctx>, [auth]) => {
      const stored = await takeChallenge(input.body.challenge, "register"),
        user = await options.user(auth, ctx);
      if (stored === null || stored.userId !== user.id) {
        return json(400, { error: "passkey_failed" });
      }
      try {
        const credential = await verifyPasskeyRegistration({
          challenge: input.body.challenge,
          policy: options.policy,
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
    prefix,
    takeChallenge,
    timeoutMs,
    userVerification,
  });
  return { ...authenticate, registerOptions, registerVerify };
}

interface PasskeyShared {
  issueChallenge(challenge: PasskeyChallenge): Promise<string>;
  prefix: string;
  takeChallenge(value: string, kind: PasskeyChallenge["kind"]): Promise<PasskeyChallenge | null>;
  timeoutMs: number;
  userVerification: "preferred" | "required";
}

function authenticatePasskeyEndpoints<Ctx, Principal, SessionData, Output, AuthValue>(
  options: PasskeyEndpointsOptions<Ctx, Principal, SessionData, Output, AuthValue>,
  shared: PasskeyShared,
): Pick<PasskeyEndpoints, "authenticateOptions" | "authenticateVerify"> {
  const { prefix, timeoutMs, userVerification } = shared;
  const authenticateOptions = defineEndpoint(
    {
      auth: "public" as const,
      input: { body: v.object({ userId: v.optional(v.string()) }) },
      method: "POST" as const,
      output: authenticateOptionsOutput,
      path: `${prefix}/authenticate/options`,
    },
    async (input, ctx: Readonly<Ctx>) => {
      const credentials =
        input.body.userId === undefined ? [] : await options.credentialsOf(input.body.userId, ctx);
      return {
        allowCredentials: descriptors(credentials),
        challenge: await shared.issueChallenge({ kind: "authenticate", userId: null }),
        rpId: options.policy.rpId,
        timeout: timeoutMs,
        userVerification,
      };
    },
  );
  const authenticateVerify = defineEndpoint(
    {
      auth: "public" as const,
      errors: { 400: failedSchema },
      input: authenticateVerifyInput,
      method: "POST" as const,
      output: options.output,
      path: `${prefix}/authenticate/verify`,
    },
    async (input, ctx: Readonly<Ctx>) => {
      const stored = await shared.takeChallenge(input.body.challenge, "authenticate");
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
          policy: options.policy,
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
  );
  return { authenticateOptions, authenticateVerify };
}
