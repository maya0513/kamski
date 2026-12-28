import {
  json,
  type Endpoint,
  type InputSpec,
  type RateLimitDeclaration,
  type Requirement,
} from "@kamski-js/backend";
import { assertAuthStateStore, type AuthStateStore } from "@kamski-js/stores";
import { v, type Schema } from "@kamski-js/validation";
import { assertAuthStateTtl, randomToken } from "./auth-state.ts";
import {
  assertPasskeyPolicy,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
  type PasskeyCredential,
  type PasskeyPolicy,
} from "./passkey.ts";
import { assertNoSingularRateLimit, defineAuthEndpoint } from "./rate-limit-options.ts";
import type { SessionManager } from "./session.ts";

export interface PasskeyEndpointsPolicy extends PasskeyPolicy {
  rpName: string;
}

export interface PasskeyUser {
  displayName: string;
  id: string;
  name: string;
}

export interface PasskeyEndpointsOptions<Ctx, Principal, Data, Output, Auth> {
  challengeStore: AuthStateStore<string>;
  challengeTtlSeconds?: number | undefined;
  credentialById(
    id: string,
    ctx: Readonly<Ctx>,
  ):
    | Promise<{ credential: PasskeyCredential; principal: Principal } | null>
    | { credential: PasskeyCredential; principal: Principal }
    | null;
  credentialsOf(
    userId: string,
    ctx: Readonly<Ctx>,
  ): Promise<readonly PasskeyCredential[]> | readonly PasskeyCredential[];
  csrfRequirement?: Requirement<true, Ctx> | undefined;
  excludeCredentialsOf?(
    auth: Auth,
    ctx: Readonly<Ctx>,
  ): Promise<readonly PasskeyCredential[]> | readonly PasskeyCredential[];
  onSignCount?(id: string, signCount: number, ctx: Readonly<Ctx>): Promise<void> | void;
  output: Schema<Output>;
  policy: PasskeyEndpointsPolicy | ((ctx: Readonly<Ctx>) => PasskeyEndpointsPolicy);
  present(principal: Principal): Output;
  rateLimits?: readonly RateLimitDeclaration<PasskeyAuthenticateVerifyInputSpec, Ctx>[] | undefined;
  register(auth: Auth, credential: PasskeyCredential, ctx: Readonly<Ctx>): Promise<void> | void;
  requirement: Requirement<Auth, Ctx>;
  session(principal: Principal): Data;
  sessions: SessionManager<Data, Ctx, boolean>;
  user(auth: Auth, ctx: Readonly<Ctx>): Promise<PasskeyUser> | PasskeyUser;
}

export interface PasskeyAuthenticateVerifyInputSpec extends InputSpec {
  body: Schema<{
    challenge: string;
    id: string;
    response: {
      authenticatorData: string;
      clientDataJSON: string;
      signature: string;
      userHandle?: string | null;
    };
  }>;
}

function authenticateVerifyBody(): PasskeyAuthenticateVerifyInputSpec["body"] {
  return v.object({
    challenge: v.string({ maxLength: 512, minLength: 1 }),
    id: v.string({ maxLength: 2048, minLength: 1 }),
    response: v.object({
      authenticatorData: v.string({ maxLength: 16_384, minLength: 1 }),
      clientDataJSON: v.string({ maxLength: 16_384, minLength: 1 }),
      signature: v.string({ maxLength: 16_384, minLength: 1 }),
      userHandle: v.optional(v.union([v.string({ maxLength: 2048 }), v.null()])),
    }),
  });
}

const credentialDescriptor = v.object({
    id: v.string(),
    type: v.literal("public-key"),
  }),
  registerOptionsOutput = v.object({
    attestation: v.literal("none"),
    authenticatorSelection: v.object({
      residentKey: v.literal("preferred"),
      userVerification: v.union([v.literal("preferred"), v.literal("required")]),
    }),
    challenge: v.string(),
    excludeCredentials: v.array(credentialDescriptor),
    pubKeyCredParams: v.array(v.object({ alg: v.number(), type: v.literal("public-key") })),
    rp: v.object({ id: v.string(), name: v.string() }),
    timeout: v.number(),
    user: v.object({
      displayName: v.string(),
      id: v.string(),
      name: v.string(),
    }),
  }),
  authenticateOptionsOutput = v.object({
    allowCredentials: v.array(credentialDescriptor),
    challenge: v.string(),
    rpId: v.string(),
    timeout: v.number(),
    userVerification: v.union([v.literal("preferred"), v.literal("required")]),
  }),
  passkeyFailed = {
    400: v.object({ error: v.literal("passkey_failed") }),
  };

async function attempt<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch {
    return null;
  }
}

interface PasskeyContext<Ctx, Principal, Data, Output, Auth> {
  challengeTtlSeconds: number;
  issueChallenge: (ceremony: string) => Promise<string>;
  options: PasskeyEndpointsOptions<Ctx, Principal, Data, Output, Auth>;
  registerAuth: { requires: readonly Requirement<unknown, Ctx>[] };
  resolvePolicy: (ctx: Readonly<Ctx>) => PasskeyEndpointsPolicy;
  takeChallenge: (challenge: string, ceremony: string) => Promise<boolean>;
}

function buildRegisterEndpoints<Ctx, Principal, Data, Output, Auth>(
  context: PasskeyContext<Ctx, Principal, Data, Output, Auth>,
): { registerOptions: Endpoint; registerVerify: Endpoint } {
  const {
    challengeTtlSeconds,
    issueChallenge,
    options,
    registerAuth,
    resolvePolicy,
    takeChallenge,
  } = context;
  const registerOptions = defineAuthEndpoint(
    {
      auth: registerAuth,
      input: { body: v.object({}) },
      method: "POST",
      output: registerOptionsOutput,
      path: "/api/auth/passkey/register/options",
    },
    async (_input: unknown, ctx: Readonly<Ctx>, [auth]: [Auth]) => {
      const policy = resolvePolicy(ctx),
        challenge = await issueChallenge("register"),
        user = await options.user(auth, ctx),
        excluded =
          options.excludeCredentialsOf === undefined
            ? []
            : await options.excludeCredentialsOf(auth, ctx);
      return {
        attestation: "none" as const,
        authenticatorSelection: {
          residentKey: "preferred" as const,
          userVerification:
            policy.requireUserVerification === true
              ? ("required" as const)
              : ("preferred" as const),
        },
        challenge,
        excludeCredentials: excluded.map((credential) => ({
          id: credential.id,
          type: "public-key" as const,
        })),
        pubKeyCredParams: [
          { alg: -7, type: "public-key" as const },
          { alg: -257, type: "public-key" as const },
        ],
        rp: { id: policy.rpId, name: policy.rpName },
        timeout: challengeTtlSeconds * 1000,
        user,
      };
    },
  );

  const registerVerify = defineAuthEndpoint(
    {
      auth: registerAuth,
      errors: passkeyFailed,
      input: {
        body: v.object({
          challenge: v.string({ maxLength: 512, minLength: 1 }),
          id: v.string({ maxLength: 2048, minLength: 1 }),
          response: v.object({
            attestationObject: v.string({ maxLength: 65_536, minLength: 1 }),
            clientDataJSON: v.string({ maxLength: 16_384, minLength: 1 }),
          }),
        }),
      },
      method: "POST",
      output: v.object({ ok: v.boolean() }),
      path: "/api/auth/passkey/register/verify",
    },
    async (
      input: {
        body: {
          challenge: string;
          id: string;
          response: { attestationObject: string; clientDataJSON: string };
        };
      },
      ctx: Readonly<Ctx>,
      [auth]: [Auth],
    ) => {
      const policy = resolvePolicy(ctx);
      if (!(await takeChallenge(input.body.challenge, "register"))) {
        return json(400, { error: "passkey_failed" });
      }
      const credential = await attempt(async () =>
        verifyPasskeyRegistration({
          challenge: input.body.challenge,
          policy,
          response: {
            attestationObject: input.body.response.attestationObject,
            clientDataJSON: input.body.response.clientDataJSON,
            id: input.body.id,
          },
        }),
      );
      if (credential === null) {
        return json(400, { error: "passkey_failed" });
      }
      await options.register(auth, credential, ctx);
      return { ok: true };
    },
  );

  return { registerOptions, registerVerify };
}

function buildAuthenticateEndpoints<Ctx, Principal, Data, Output, Auth>(
  context: PasskeyContext<Ctx, Principal, Data, Output, Auth>,
): { authenticateOptions: Endpoint; authenticateVerify: Endpoint } {
  const { challengeTtlSeconds, issueChallenge, options, resolvePolicy, takeChallenge } = context;
  const authenticateOptions = defineAuthEndpoint(
    {
      auth: "public",
      input: {
        body: v.object({ userId: v.optional(v.string({ maxLength: 512 })) }),
      },
      method: "POST",
      output: authenticateOptionsOutput,
      path: "/api/auth/passkey/authenticate/options",
    },
    async (input: { body: { userId?: string } }, ctx: Readonly<Ctx>) => {
      const policy = resolvePolicy(ctx),
        challenge = await issueChallenge("authenticate"),
        allowed =
          input.body.userId === undefined
            ? []
            : await options.credentialsOf(input.body.userId, ctx);
      return {
        allowCredentials: allowed.map((credential) => ({
          id: credential.id,
          type: "public-key" as const,
        })),
        challenge,
        rpId: policy.rpId,
        timeout: challengeTtlSeconds * 1000,
        userVerification:
          policy.requireUserVerification === true ? ("required" as const) : ("preferred" as const),
      };
    },
  );

  const authenticateVerify = defineAuthEndpoint(
    {
      auth: "public",
      errors: passkeyFailed,
      input: { body: authenticateVerifyBody() },
      method: "POST",
      output: options.output,
      path: "/api/auth/passkey/authenticate/verify",
      rateLimits: options.rateLimits,
    },
    async (
      input: {
        body: {
          challenge: string;
          id: string;
          response: {
            authenticatorData: string;
            clientDataJSON: string;
            signature: string;
            userHandle?: string | null;
          };
        };
      },
      ctx: Readonly<Ctx>,
    ) => {
      const policy = resolvePolicy(ctx);
      if (!(await takeChallenge(input.body.challenge, "authenticate"))) {
        return json(400, { error: "passkey_failed" });
      }
      const found = await options.credentialById(input.body.id, ctx);
      if (found === null) {
        return json(400, { error: "passkey_failed" });
      }
      const verified = await attempt(async () =>
        verifyPasskeyAssertion({
          challenge: input.body.challenge,
          credential: found.credential,
          policy,
          response: {
            authenticatorData: input.body.response.authenticatorData,
            clientDataJSON: input.body.response.clientDataJSON,
            id: input.body.id,
            signature: input.body.response.signature,
          },
        }),
      );
      if (verified === null) {
        return json(400, { error: "passkey_failed" });
      }
      const { signCount } = verified;
      await options.onSignCount?.(input.body.id, signCount, ctx);
      const created = await options.sessions.createSession(options.session(found.principal)),
        response = json(200, options.present(found.principal));
      response.headers.append("set-cookie", created.setCookie);
      response.headers.append("set-cookie", created.csrfSetCookie);
      return response;
    },
  );

  return { authenticateOptions, authenticateVerify };
}

export function definePasskeyEndpoints<Ctx, Principal, Data, Output, Auth>(
  options: PasskeyEndpointsOptions<Ctx, Principal, Data, Output, Auth>,
): {
  authenticateOptions: Endpoint;
  authenticateVerify: Endpoint;
  registerOptions: Endpoint;
  registerVerify: Endpoint;
} {
  assertNoSingularRateLimit("passkey endpoints", options);
  const challengeStore = assertAuthStateStore<string>(
      options.challengeStore,
      "passkey endpoints challengeStore",
    ),
    challengeTtlSeconds = options.challengeTtlSeconds ?? 600;
  assertAuthStateTtl("challengeTtlSeconds", challengeTtlSeconds);
  if (typeof options.policy !== "function") {
    assertPasskeyPolicy(options.policy);
  }
  const resolvePolicy = (ctx: Readonly<Ctx>): PasskeyEndpointsPolicy =>
      assertPasskeyPolicy(
        typeof options.policy === "function" ? options.policy(ctx) : options.policy,
      ) as PasskeyEndpointsPolicy,
    issueChallenge = async (ceremony: string): Promise<string> => {
      const challenge = randomToken();
      await challengeStore.put(challenge, ceremony, challengeTtlSeconds);
      return challenge;
    },
    takeChallenge = async (challenge: string, ceremony: string): Promise<boolean> =>
      (await challengeStore.take(challenge)) === ceremony,
    registerAuth =
      options.csrfRequirement === undefined
        ? { requires: [options.requirement] }
        : { requires: [options.requirement, options.csrfRequirement] };

  const context: PasskeyContext<Ctx, Principal, Data, Output, Auth> = {
    challengeTtlSeconds,
    issueChallenge,
    options,
    registerAuth,
    resolvePolicy,
    takeChallenge,
  };
  return { ...buildAuthenticateEndpoints(context), ...buildRegisterEndpoints(context) };
}
