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
