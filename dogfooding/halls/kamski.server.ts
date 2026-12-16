import { defineServer } from "@kamski-js/frontend";
import type { SessionManager } from "@kamski-js/auth";
import { halls, seedBookings, users, type Booking, type Hall, type User } from "./server/data.ts";
import { bindSessionEnv, sessions, type SessionData } from "./server/sessions.ts";

class Counters {
  public nextBooking: number;
  public constructor(nextBooking: number) {
    this.nextBooking = nextBooking;
  }
}

class MutableList<T> extends Array<T> {
  public constructor(items: readonly T[] | number) {
    super();
    if (typeof items === "number") {
      this.length = items;
    } else {
      this.push(...items);
    }
  }
}

export interface AppCtx {
  bookings: Booking[];
  halls: Hall[];
  counters: Counters;
  sessions: SessionManager<SessionData>;
  users: User[];
}

export function createCtx(env?: unknown): AppCtx {
  bindSessionEnv(env);
  return {
    bookings: new MutableList(seedBookings.map((booking) => ({ ...booking }))),
    halls: halls.map((hall) => ({ ...hall, equipment: [...hall.equipment] })),
    counters: new Counters(seedBookings.length + 1),
    sessions,
    users: users.map((user) => ({ ...user })),
  };
}

export default defineServer<AppCtx>({ createCtx });
