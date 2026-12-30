import { json, type RateLimitDeclaration, type Requirement } from "@kamski-js/backend";
import { assertAuthStateStore, type AuthStateStore } from "@kamski-js/stores";
import type { Schema } from "@kamski-js/validation";
import { assertAuthStateTtl, randomToken } from "./auth-state.ts";
import {
  assertPasskeyPolicy,
  verifyPasskeyAssertion,
  verifyPasskeyRegistration,
  type PasskeyCredential,
  type PasskeyPolicy,
} from "./passkey.ts";
import {
  authenticateOptionsInput,
  authenticateOptionsOutput,
  authenticateVerifyInput,
  passkeyFailed,
  registerOptionsOutput,
  registerVerifyInput,
  registerVerifyOutput,
  type PasskeyAuthenticateVerifyInputSpec,
  type PasskeyChallenge,
  type PasskeyEndpoints,
} from "./passkey-endpoint-declarations.ts";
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
  challengeStore: AuthStateStore<PasskeyChallenge>;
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

async function attempt<T>(run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch {
    return null;
  }
}

interface PasskeyContext<Ctx, Principal, Data, Output, Auth> {
  challengeTtlSeconds: number;
  issueChallenge: (challenge: PasskeyChallenge) => Promise<string>;
  options: PasskeyEndpointsOptions<Ctx, Principal, Data, Output, Auth>;
  registerAuth: { requires: readonly Requirement<unknown, Ctx>[] };
  resolvePolicy: (ctx: Readonly<Ctx>) => PasskeyEndpointsPolicy;
  takeChallenge: (
    challenge: string,
    kind: PasskeyChallenge["kind"],
  ) => Promise<PasskeyChallenge | null>;
}

function buildRegisterEndpoints<Ctx, Principal, Data, Output, Auth>(
  context: PasskeyContext<Ctx, Principal, Data, Output, Auth>,
): Pick<PasskeyEndpoints<Ctx, Output>, "registerOptions" | "registerVerify"> {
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
      invalidates: [],
      method: "POST",
      output: registerOptionsOutput,
      path: "/api/auth/passkey/register/options",
    },
    async (_input: unknown, ctx: Readonly<Ctx>, [auth]: [Auth]) => {
      const policy = resolvePolicy(ctx),
        user = await options.user(auth, ctx),
        challenge = await issueChallenge({ kind: "register", userId: user.id }),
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
      input: registerVerifyInput,
      invalidates: [],
      method: "POST",
      output: registerVerifyOutput,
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
      const policy = resolvePolicy(ctx),
        stored = await takeChallenge(input.body.challenge, "register"),
        user = await options.user(auth, ctx);
      if (stored === null || stored.userId !== user.id) {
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
      return { id: credential.id, ok: true as const };
    },
  );

  return {
    registerOptions: registerOptions as PasskeyEndpoints<Ctx, Output>["registerOptions"],
    registerVerify: registerVerify as PasskeyEndpoints<Ctx, Output>["registerVerify"],
  };
}

function buildAuthenticateEndpoints<Ctx, Principal, Data, Output, Auth>(
  context: PasskeyContext<Ctx, Principal, Data, Output, Auth>,
): Pick<PasskeyEndpoints<Ctx, Output>, "authenticateOptions" | "authenticateVerify"> {
  const { challengeTtlSeconds, issueChallenge, options, resolvePolicy, takeChallenge } = context;
  const authenticateOptions = defineAuthEndpoint(
    {
      auth: "public",
      input: authenticateOptionsInput,
      invalidates: [],
      method: "POST",
      output: authenticateOptionsOutput,
      path: "/api/auth/passkey/authenticate/options",
    },
    async (input: { body: { userId?: string } }, ctx: Readonly<Ctx>) => {
      const policy = resolvePolicy(ctx),
        challenge = await issueChallenge({ kind: "authenticate", userId: null }),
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
      input: authenticateVerifyInput,
      invalidates: [],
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
      if ((await takeChallenge(input.body.challenge, "authenticate")) === null) {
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

  return {
    authenticateOptions: authenticateOptions as PasskeyEndpoints<
      Ctx,
      Output
    >["authenticateOptions"],
    authenticateVerify: authenticateVerify as PasskeyEndpoints<Ctx, Output>["authenticateVerify"],
  };
}

export function definePasskeyEndpoints<Ctx, Principal, Data, Output, Auth>(
  options: PasskeyEndpointsOptions<Ctx, Principal, Data, Output, Auth>,
): PasskeyEndpoints<Ctx, Output> {
  assertNoSingularRateLimit("passkey endpoints", options);
  const challengeStore = assertAuthStateStore<PasskeyChallenge>(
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
    issueChallenge = async (stored: PasskeyChallenge): Promise<string> => {
      const challenge = randomToken();
      await challengeStore.put(challenge, stored, challengeTtlSeconds);
      return challenge;
    },
    takeChallenge = async (
      challenge: string,
      kind: PasskeyChallenge["kind"],
    ): Promise<PasskeyChallenge | null> => {
      const stored = await challengeStore.take(challenge);
      return stored?.kind === kind ? stored : null;
    },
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
