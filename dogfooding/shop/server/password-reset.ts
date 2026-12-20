import { absoluteSiteUrl } from "@kamski-js/backend";
import type { User } from "./data.ts";
import { hashPassword } from "./passwords.ts";
import type { ShopDb } from "./shop-db-core.ts";

export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;


export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function encodeBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function newResetToken(): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashResetToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return encodeBase64Url(new Uint8Array(digest));
}

export interface PasswordResetDeps {
  db: ShopDb;
  enqueueMailDrain(): Promise<void>;
  site: string | undefined;
  users: readonly User[];
}

export async function requestPasswordReset(
  deps: PasswordResetDeps,
  email: string,
  now: number = Date.now(),
): Promise<void> {
  const user = deps.users.find((entry) => normalizeEmail(entry.email) === normalizeEmail(email));
  if (user === undefined) {
    await hashResetToken(newResetToken());
    return;
  }
  const token = newResetToken();
  const link = absoluteSiteUrl(deps.site, `/reset-password?token=${token}`);
  await deps.db.issuePasswordReset({
    body: [
      `Hello ${user.name},`,
      "",
      "Use this link within 30 minutes to choose a new Corner Shop password:",
      link,
      "",
      "If you did not ask for this, you can ignore this email.",
    ].join("\n"),
    expiresAt: now + PASSWORD_RESET_TTL_MS,
    now,
    outboxId: crypto.randomUUID(),
    recipient: user.email,
    subject: "Reset your Corner Shop password",
    tokenHash: await hashResetToken(token),
    userId: user.id,
  });
  try {
    await deps.enqueueMailDrain();
  } catch {
    return;
  }
}

export async function confirmPasswordReset(
  db: ShopDb,
  token: string,
  password: string,
  now: number = Date.now(),
): Promise<boolean> {
  const tokenHash = await hashResetToken(token);
  const userId = await db.resetTokenUserId(tokenHash, now);
  if (userId === undefined) {
    return false;
  }
  const result = await db.redeemPasswordReset(tokenHash, await hashPassword(password), now);
  return result.ok;
}
