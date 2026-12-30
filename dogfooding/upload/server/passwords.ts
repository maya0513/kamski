import { definePasswordHasher } from "@kamski-js/auth";
import { lookupEnv } from "@kamski-js/backend";

export interface PasswordCredential {
  passwordEnv: string;
  passwordHash: string;
}

export const passwordHasher = definePasswordHasher({
  algorithm: "pbkdf2-sha256",
  iterations: 100_000,
  saltBytes: 16,
  transport: "workers",
});

export async function verifyCredentialPassword(
  credential: PasswordCredential | undefined,
  password: string,
  env: unknown,
  production = false,
): Promise<boolean> {
  if (credential === undefined) {
    return passwordHasher.verifyDummy(password);
  }
  const { value: override } = lookupEnv(credential.passwordEnv, env, { production });
  if (override === undefined && production) {
    throw new Error(`${credential.passwordEnv} must be set in production`);
  }
  if (override !== undefined) {
    return passwordHasher.verify(password, await passwordHasher.hash(override));
  }
  return passwordHasher.verify(password, credential.passwordHash);
}
