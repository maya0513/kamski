import { defineServer } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/backend";
import { halls, seedBookings, users, type Booking, type Hall, type User } from "./server/data.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";

export interface AppCtx {
  bookings: Booking[];
  halls: Hall[];
  counters: { nextBooking: number };
  sessions: SessionManager<SessionData>;
  users: User[];
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  return {
    bookings: seedBookings.map((booking) => ({ ...booking })),
    halls: halls.map((hall) => ({ ...hall, equipment: [...hall.equipment] })),
    counters: { nextBooking: seedBookings.length + 1 },
    sessions,
    users: users.map((user) => ({ ...user })),
  };
}

export default defineServer<AppCtx>({ createCtx });
