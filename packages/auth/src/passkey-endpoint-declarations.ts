import type {
  DeclaredEndpoint,
  EmptyDeclaration,
  InputSpec,
  RateLimitDeclaration,
} from "@kamski-js/backend";
import { v, type Infer } from "@kamski-js/validation";

export interface PasskeyChallenge {
  kind: "authenticate" | "register";
  userId: string | null;
}

export interface PasskeyAuthenticateVerifyInputSpec extends InputSpec {
  body: typeof authenticateVerifyInput.body;
}

const userHandleSchema = v.optional(v.union([v.string({ maxLength: 2048 }), v.null()])),
  userVerificationSchema = v.union([v.literal("preferred"), v.literal("required")]),
  pubKeyCredParamSchema = v.object({ alg: v.number(), type: v.literal("public-key") });

export const authenticateVerifyInput = {
  body: v.object({
    challenge: v.string({ maxLength: 512, minLength: 1 }),
    id: v.string({ maxLength: 2048, minLength: 1 }),
    response: v.object({
      authenticatorData: v.string({ maxLength: 16_384, minLength: 1 }),
      clientDataJSON: v.string({ maxLength: 16_384, minLength: 1 }),
      signature: v.string({ maxLength: 16_384, minLength: 1 }),
      userHandle: userHandleSchema,
    }),
  }),
};
export const authenticateOptionsInput = {
  body: v.object({ userId: v.optional(v.string({ maxLength: 512 })) }),
};
export const registerVerifyInput = {
  body: v.object({
    challenge: v.string({ maxLength: 512, minLength: 1 }),
    id: v.string({ maxLength: 2048, minLength: 1 }),
    response: v.object({
      attestationObject: v.string({ maxLength: 65_536, minLength: 1 }),
      clientDataJSON: v.string({ maxLength: 16_384, minLength: 1 }),
    }),
  }),
};
export const registerVerifyOutput = v.object({ id: v.string(), ok: v.literal(true) });

export type PasskeyAuthenticateOptionsInputSpec = typeof authenticateOptionsInput;
export type PasskeyRegisterVerifyInputSpec = typeof registerVerifyInput;

const credentialDescriptor = v.object({
  id: v.string(),
  type: v.literal("public-key"),
});
export const registerOptionsOutput = v.object({
  attestation: v.literal("none"),
  authenticatorSelection: v.object({
    residentKey: v.literal("preferred"),
    userVerification: userVerificationSchema,
  }),
  challenge: v.string(),
  excludeCredentials: v.array(credentialDescriptor),
  pubKeyCredParams: v.array(pubKeyCredParamSchema),
  rp: v.object({ id: v.string(), name: v.string() }),
  timeout: v.number(),
  user: v.object({
    displayName: v.string(),
    id: v.string(),
    name: v.string(),
  }),
});
export const authenticateOptionsOutput = v.object({
  allowCredentials: v.array(credentialDescriptor),
  challenge: v.string(),
  rpId: v.string(),
  timeout: v.number(),
  userVerification: userVerificationSchema,
});
export const passkeyFailed = {
  400: v.object({ error: v.literal("passkey_failed") }),
};

export interface PasskeyEndpoints<Ctx, Output> {
  authenticateOptions: DeclaredEndpoint<
    PasskeyAuthenticateOptionsInputSpec,
    Infer<typeof authenticateOptionsOutput>,
    Ctx,
    { errors: EmptyDeclaration },
    "POST",
    EmptyDeclaration
  >;
  authenticateVerify: DeclaredEndpoint<
    PasskeyAuthenticateVerifyInputSpec,
    Output,
    Ctx,
    {
      errors: typeof passkeyFailed;
      rateLimits: readonly RateLimitDeclaration<PasskeyAuthenticateVerifyInputSpec, Ctx>[];
    },
    "POST",
    EmptyDeclaration
  >;
  registerOptions: DeclaredEndpoint<
    EmptyDeclaration,
    Infer<typeof registerOptionsOutput>,
    Ctx,
    { errors: EmptyDeclaration },
    "POST",
    EmptyDeclaration
  >;
  registerVerify: DeclaredEndpoint<
    PasskeyRegisterVerifyInputSpec,
    Infer<typeof registerVerifyOutput>,
    Ctx,
    { errors: typeof passkeyFailed },
    "POST",
    EmptyDeclaration
  >;
}
