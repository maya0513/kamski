import { definePasswordHasher } from "@kamski-js/auth";

export const passwordHasher = definePasswordHasher({
  algorithm: "pbkdf2-sha256",
  iterations: 100_000,
  saltBytes: 16,
  transport: "workers",
});

export async function verifyUserPassword(
  passwordHash: string | undefined,
  password: string,
): Promise<boolean> {
  if (passwordHash === undefined) {
    return passwordHasher.verifyDummy(password);
  }
  return passwordHasher.verify(password, passwordHash);
}
