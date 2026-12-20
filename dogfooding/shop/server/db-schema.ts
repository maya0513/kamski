import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const stockTable = sqliteTable("stock", {
  qty: integer("qty").notNull(),
  slug: text("slug").primaryKey(),
});

export const couponsTable = sqliteTable("coupons", {
  code: text("code").primaryKey(),
  maxUses: integer("max_uses").notNull(),
  minTotal: integer("min_total").notNull(),
  percent: integer("percent").notNull(),
  usedCount: integer("used_count").notNull(),
});

export const ordersTable = sqliteTable("orders", {
  address: text("address").notNull(),
  couponCode: text("coupon_code"),
  discount: integer("discount").notNull(),
  id: text("id").primaryKey(),
  placedAt: text("placed_at").notNull(),
  status: text("status").notNull(),
  subtotal: integer("subtotal").notNull(),
  total: integer("total").notNull(),
  userId: text("user_id").notNull(),
  userName: text("user_name").notNull(),
});

export const orderLinesTable = sqliteTable("order_lines", {
  name: text("name").notNull(),
  orderId: text("order_id").notNull(),
  price: integer("price").notNull(),
  productId: text("product_id").notNull(),
  qty: integer("qty").notNull(),
});

export const credentialsTable = sqliteTable("user_credentials", {
  authVersion: integer("auth_version").notNull(),
  passwordHash: text("password_hash").notNull(),
  userId: text("user_id").primaryKey(),
});

export const passwordResetTokensTable = sqliteTable("password_reset_tokens", {
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  tokenHash: text("token_hash").primaryKey(),
  usedAt: integer("used_at"),
  userId: text("user_id").notNull(),
});

export const emailOutboxTable = sqliteTable("email_outbox", {
  attempts: integer("attempts").notNull(),
  body: text("body").notNull(),
  createdAt: integer("created_at").notNull(),
  id: text("id").primaryKey(),
  lastError: text("last_error"),
  nextAttemptAt: integer("next_attempt_at"),
  recipient: text("recipient").notNull(),
  sentAt: integer("sent_at"),
  status: text("status").notNull(),
  subject: text("subject").notNull(),
});
