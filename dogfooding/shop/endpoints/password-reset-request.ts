import { definePasswordResetRequestEndpoint } from "@kamski-js/auth";
import type { AppCtx } from "../kamski.server.ts";
import { normalizeEmail } from "../server/account-policy.ts";
import type { User } from "../server/data.ts";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export default definePasswordResetRequestEndpoint<AppCtx, User>({
  afterIssue: async (ctx) => {
    await ctx.jobQueue.enqueue("deliverMail", null);
  },
  findUser: (email, ctx) =>
    ctx.users.find((entry) => normalizeEmail(entry.email) === normalizeEmail(email)),
  mail: (user, link) => ({
    body: [
      `Hello ${user.name},`,
      "",
      "Use this link within 30 minutes to choose a new Corner Shop password:",
      link,
      "",
      "If you did not ask for this, you can ignore this email.",
    ].join("\n"),
    html: [
      `<p>Hello ${escapeHtml(user.name)},</p>`,
      `<p>Use this link within 30 minutes to choose a new Corner Shop password: <a href="${escapeHtml(link)}">Reset your password</a></p>`,
      "<p>If you did not ask for this, you can ignore this email.</p>",
    ].join("\n"),
    subject: "Reset your Corner Shop password",
  }),
  rateLimits: [
    {
      limit: 3,
      store: (ctx: Readonly<AppCtx>) => ctx.rateLimitStore,
      windowSeconds: 900,
    },
    {
      key: "ip",
      limit: 10,
      onMissingIp: "reject",
      store: (ctx: Readonly<AppCtx>) => ctx.rateLimitStore,
      windowSeconds: 900,
    },
  ],
  recipient: (user) => user.email,
  site: (ctx) => ctx.site,
  store: (ctx) => ctx.passwordReset,
  ttlMs: 30 * 60 * 1000,
  userId: (user) => user.id,
});
