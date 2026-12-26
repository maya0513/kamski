import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import type { SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { coupons, products, type Order, type OrderLine } from "./data.ts";
import type {
  MailOutboxStore,
  PasswordChangeStore,
  PasswordCredentialTable,
  PasswordResetStore,
} from "@kamski-js/stores";
import {
  couponsTable,
  credentialsTable,
  orderLinesTable,
  ordersTable,
  stockTable,
} from "./db-schema.ts";

export interface StoredCredential {
  authVersion: number;
  passwordHash: string;
  userId: string;
}

export const shopCredentialTable: PasswordCredentialTable = {
  epochColumn: "auth_version",
  initialEpoch: 1,
  passwordHashColumn: "password_hash",
  table: "user_credentials",
  userIdColumn: "user_id",
};

export interface ShopDatabase {
  db: ShopDb;
  mailOutbox: MailOutboxStore;
  passwordChange: PasswordChangeStore;
  passwordReset: PasswordResetStore;
}

export interface CouponView {
  code: string;
  minTotal: number;
  percent: number;
  remaining: number;
}

export type CouponCheck =
  | { ok: true; discount: number }
  | { ok: false; error: "coupon_exhausted" | "coupon_minimum" | "unknown_coupon" };

export interface PlaceOrderInput {
  address: string;
  couponCode: string | undefined;
  lines: OrderLine[];
  subtotal: number;
  userId: string;
  userName: string;
}

export type PlaceOrderResult =
  | { ok: true; order: Order }
  | { ok: false; error: "insufficient_stock"; slug: string }
  | { ok: false; error: "coupon_exhausted" | "coupon_minimum" | "unknown_coupon" };

export type CancelOrderResult =
  | { ok: true; order: Order }
  | { ok: false; error: "already_cancelled" | "already_paid" | "order_not_found" };

export type MarkOrderPaidResult =
  | { duplicate: boolean; ok: true; order: Order }
  | { ok: false; error: "amount_mismatch" | "order_cancelled" | "order_not_found" };

export interface ShopDb {
  credentialFor(userId: string): Promise<StoredCredential | undefined>;
  replacePasswordHash(
    userId: string,
    expectedPasswordHash: string,
    passwordHash: string,
  ): Promise<boolean>;
  cancelOrder(userId: string, orderId: string): Promise<CancelOrderResult>;
  checkCoupon(code: string, subtotal: number): Promise<CouponCheck>;
  countOrders(): Promise<number>;
  getOrder(userId: string, orderId: string): Promise<Order | undefined>;
  listCoupons(): Promise<CouponView[]>;
  listOrders(
    userId: string,
    page: number,
    perPage: number,
  ): Promise<{ orders: Order[]; total: number }>;
  markOrderPaid(orderId: string, amount: number): Promise<MarkOrderPaidResult>;
  placeOrder(input: PlaceOrderInput): Promise<PlaceOrderResult>;
  stockLevels(): Promise<Record<string, number>>;
}

type OrderRow = typeof ordersTable.$inferSelect;

function toOrder(row: OrderRow, lines: OrderLine[]): Order {
  return {
    address: row.address,
    couponCode: row.couponCode,
    discount: row.discount,
    id: row.id,
    lines,
    placedAt: row.placedAt,
    status: row.status as Order["status"],
    subtotal: row.subtotal,
    total: row.total,
    userId: row.userId,
    userName: row.userName,
  };
}

export function createShopDbCore(db: SqliteRemoteDatabase): ShopDb {
  let ready: Promise<void> | null = null;
  let writeQueue: Promise<unknown> = Promise.resolve();

  const ensure = (): Promise<void> => {
    ready ??= (async (): Promise<void> => {
      for (const ddl of [
        sql`CREATE TABLE IF NOT EXISTS stock (slug TEXT PRIMARY KEY, qty INTEGER NOT NULL)`,
        sql`CREATE TABLE IF NOT EXISTS coupons (code TEXT PRIMARY KEY, percent INTEGER NOT NULL, min_total INTEGER NOT NULL, max_uses INTEGER NOT NULL, used_count INTEGER NOT NULL)`,
        sql`CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, user_name TEXT NOT NULL, address TEXT NOT NULL, subtotal INTEGER NOT NULL, discount INTEGER NOT NULL, total INTEGER NOT NULL, coupon_code TEXT, status TEXT NOT NULL, placed_at TEXT NOT NULL)`,
        sql`CREATE TABLE IF NOT EXISTS order_lines (order_id TEXT NOT NULL, product_id TEXT NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL, qty INTEGER NOT NULL)`,
        sql`CREATE TABLE IF NOT EXISTS user_credentials (user_id TEXT PRIMARY KEY, password_hash TEXT NOT NULL, auth_version INTEGER NOT NULL)`,
      ]) {
        await db.run(ddl);
      }
      await db
        .insert(stockTable)
        .values(products.map((product) => ({ qty: product.stock, slug: product.slug })))
        .onConflictDoNothing();
      await db
        .insert(couponsTable)
        .values(coupons.map((coupon) => ({ ...coupon, usedCount: 0 })))
        .onConflictDoNothing();
    })();
    return ready;
  };

  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const run = writeQueue.then(work, work);
    writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const linesFor = async (orderIds: string[]): Promise<Map<string, OrderLine[]>> => {
    const grouped = new Map<string, OrderLine[]>();
    if (orderIds.length === 0) {
      return grouped;
    }
    const rows = await db
      .select()
      .from(orderLinesTable)
      .where(inArray(orderLinesTable.orderId, orderIds));
    for (const row of rows) {
      const lines = grouped.get(row.orderId) ?? [];
      lines.push({ name: row.name, price: row.price, productId: row.productId, qty: row.qty });
      grouped.set(row.orderId, lines);
    }
    return grouped;
  };

  const countOrders = async (userId?: string): Promise<number> => {
    const query = db.select({ n: sql<number>`count(*)` }).from(ordersTable);
    const counted =
      userId === undefined ? await query : await query.where(eq(ordersTable.userId, userId));
    return (counted[0] as { n: number }).n;
  };

  const findOrderRow = async (userId: string, orderId: string) => {
    const rows = await db
      .select()
      .from(ordersTable)
      .where(and(eq(ordersTable.id, orderId), eq(ordersTable.userId, userId)));
    return rows[0];
  };

  const checkCoupon = async (code: string, subtotal: number): Promise<CouponCheck> => {
    await ensure();
    const rows = await db.select().from(couponsTable).where(eq(couponsTable.code, code));
    const coupon = rows[0];
    if (coupon === undefined) {
      return { error: "unknown_coupon", ok: false };
    }
    if (subtotal < coupon.minTotal) {
      return { error: "coupon_minimum", ok: false };
    }
    if (coupon.usedCount >= coupon.maxUses) {
      return { error: "coupon_exhausted", ok: false };
    }
    return { discount: Math.floor((subtotal * coupon.percent) / 100), ok: true };
  };

  const releaseStock = async (lines: OrderLine[]): Promise<void> => {
    for (const line of lines) {
      await db
        .update(stockTable)
        .set({ qty: sql`${stockTable.qty} + ${line.qty}` })
        .where(eq(stockTable.slug, line.productId));
    }
  };

  const placeOrder = (input: PlaceOrderInput): Promise<PlaceOrderResult> =>
    serialize(async (): Promise<PlaceOrderResult> => {
      await ensure();
      const reserved: OrderLine[] = [];
      for (const line of input.lines) {
        const updated = await db
          .update(stockTable)
          .set({ qty: sql`${stockTable.qty} - ${line.qty}` })
          .where(and(eq(stockTable.slug, line.productId), gte(stockTable.qty, line.qty)))
          .returning();
        if (updated.length === 0) {
          await releaseStock(reserved);
          return { error: "insufficient_stock", ok: false, slug: line.productId };
        }
        reserved.push(line);
      }
      let discount = 0;
      if (input.couponCode !== undefined) {
        const check = await checkCoupon(input.couponCode, input.subtotal);
        if (!check.ok) {
          await releaseStock(reserved);
          return check;
        }
        await db
          .update(couponsTable)
          .set({ usedCount: sql`${couponsTable.usedCount} + 1` })
          .where(
            and(
              eq(couponsTable.code, input.couponCode),
              sql`${couponsTable.usedCount} < ${couponsTable.maxUses}`,
            ),
          );
        discount = check.discount;
      }
      const orderCount = await countOrders();
      const order: Order = {
        address: input.address,
        couponCode: input.couponCode ?? null,
        discount,
        id: `order-${orderCount + 1}`,
        lines: input.lines,
        placedAt: new Date().toISOString(),
        status: "placed",
        subtotal: input.subtotal,
        total: input.subtotal - discount,
        userId: input.userId,
        userName: input.userName,
      };
      await db.insert(ordersTable).values(order);
      await db
        .insert(orderLinesTable)
        .values(input.lines.map((line) => ({ ...line, orderId: order.id })));
      return { ok: true, order };
    });

  const cancelOrder = (userId: string, orderId: string): Promise<CancelOrderResult> =>
    serialize(async (): Promise<CancelOrderResult> => {
      await ensure();
      const row = await findOrderRow(userId, orderId);
      if (row === undefined) {
        return { error: "order_not_found", ok: false };
      }
      if (row.status === "cancelled") {
        return { error: "already_cancelled", ok: false };
      }
      if (row.status === "paid") {
        return { error: "already_paid", ok: false };
      }
      await db
        .update(ordersTable)
        .set({ status: "cancelled" })
        .where(and(eq(ordersTable.id, orderId), eq(ordersTable.status, "placed")));
      const grouped = await linesFor([orderId]);
      const lines = grouped.get(orderId) as OrderLine[];
      await releaseStock(lines);
      if (row.couponCode !== null) {
        await db
          .update(couponsTable)
          .set({ usedCount: sql`${couponsTable.usedCount} - 1` })
          .where(eq(couponsTable.code, row.couponCode));
      }
      return { ok: true, order: toOrder({ ...row, status: "cancelled" }, lines) };
    });

  const markOrderPaid = (orderId: string, amount: number): Promise<MarkOrderPaidResult> =>
    serialize(async (): Promise<MarkOrderPaidResult> => {
      await ensure();
      const rows = await db.select().from(ordersTable).where(eq(ordersTable.id, orderId));
      const row = rows[0];
      if (row === undefined) {
        return { error: "order_not_found", ok: false };
      }
      if (row.total !== amount) {
        return { error: "amount_mismatch", ok: false };
      }
      if (row.status === "cancelled") {
        return { error: "order_cancelled", ok: false };
      }
      const grouped = await linesFor([orderId]);
      const lines = grouped.get(orderId) as OrderLine[];
      if (row.status === "paid") {
        return { duplicate: true, ok: true, order: toOrder(row, lines) };
      }
      await db
        .update(ordersTable)
        .set({ status: "paid" })
        .where(and(eq(ordersTable.id, orderId), eq(ordersTable.status, "placed")));
      return { duplicate: false, ok: true, order: toOrder({ ...row, status: "paid" }, lines) };
    });

  return {
    cancelOrder,
    checkCoupon,
    credentialFor: async (userId) => {
      await ensure();
      const rows = await db
        .select()
        .from(credentialsTable)
        .where(eq(credentialsTable.userId, userId));
      return rows[0];
    },
    replacePasswordHash: async (userId, expectedPasswordHash, passwordHash) => {
      await ensure();
      const updated = await db
        .update(credentialsTable)
        .set({ passwordHash })
        .where(
          and(
            eq(credentialsTable.userId, userId),
            eq(credentialsTable.passwordHash, expectedPasswordHash),
          ),
        )
        .returning();
      return updated.length > 0;
    },
    countOrders: async () => {
      await ensure();
      return countOrders();
    },
    getOrder: async (userId, orderId) => {
      await ensure();
      const row = await findOrderRow(userId, orderId);
      if (row === undefined) {
        return undefined;
      }
      const grouped = await linesFor([orderId]);
      return toOrder(row, grouped.get(orderId) as OrderLine[]);
    },
    listCoupons: async () => {
      await ensure();
      const rows = await db.select().from(couponsTable).orderBy(asc(couponsTable.code));
      return rows.map((row) => ({
        code: row.code,
        minTotal: row.minTotal,
        percent: row.percent,
        remaining: row.maxUses - row.usedCount,
      }));
    },
    listOrders: async (userId, page, perPage) => {
      await ensure();
      const total = await countOrders(userId);
      const rows = await db
        .select()
        .from(ordersTable)
        .where(eq(ordersTable.userId, userId))
        .orderBy(desc(ordersTable.placedAt), desc(ordersTable.id))
        .limit(perPage)
        .offset((page - 1) * perPage);
      const grouped = await linesFor(rows.map((row) => row.id));
      return {
        orders: rows.map((row) => toOrder(row, grouped.get(row.id) as OrderLine[])),
        total,
      };
    },
    markOrderPaid,
    placeOrder,
    stockLevels: async () => {
      await ensure();
      const rows = await db.select().from(stockTable);
      return Object.fromEntries(rows.map((row) => [row.slug, row.qty]));
    },
  };
}
