import { defineServer, mutable, type ServerPlatform } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/auth";
import { halls, seedBookings, users, type Booking, type Hall, type User } from "./server/data.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";
import { appEnv, platformSource, testPlatform, type AppBindings, type AppEnv } from "./server/env.ts";

export interface AppCtx {
  env: AppEnv;
  bookings: Booking[];
  halls: Hall[];
  counters: { nextBooking: number };
  sessions: SessionManager<SessionData>;
  users: User[];
}

export function createCtx(
  platform: ServerPlatform<AppEnv, AppBindings> = testPlatform(),
): Omit<AppCtx, "env"> {
  bindSessionEnv(platformSource(platform), { production: platform.production });
  return {
    bookings: mutable(seedBookings.map((booking) => ({ ...booking }))),
    halls: halls.map((hall) => ({ ...hall, equipment: [...hall.equipment] })),
    counters: mutable({ nextBooking: seedBookings.length + 1 }),
    sessions,
    users: users.map((user) => ({ ...user })),
  };
}

export default defineServer<AppCtx, typeof appEnv.shape>({ createCtx, env: appEnv });
