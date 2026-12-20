import type { PasswordPolicy } from "@kamski-js/auth";
import { defineMailOutboxPolicy, type MailOutboxPolicy, type MailSender } from "@kamski-js/stores";

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export const passwordPolicy: PasswordPolicy = { maxLength: 128, minLength: 8 };

export const mailOutboxPolicy: Readonly<MailOutboxPolicy> = defineMailOutboxPolicy({
  backoffBaseMs: 60_000,
  backoffMaxMs: 3_600_000,
  bodyRetention: "clear-on-terminal",
  leaseMs: 60_000,
  maxAttempts: 5,
});

export const unconfiguredMailSender: MailSender = async () => {
  throw new Error("no mail provider is configured");
};
