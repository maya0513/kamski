import { isRecord } from "./auth-state.ts";

export interface SessionVersionOptions<Data, Ctx> {
  current(data: Data, ctx: Ctx): unknown;
  of(data: Data): unknown;
  refresh?(data: Data, ctx: Ctx): Promise<Data | null> | Data | null;
}

export function assertSessionVersion<Data, Ctx>(
  version: SessionVersionOptions<Data, Ctx>,
): SessionVersionOptions<Data, Ctx> {
  if (
    !isRecord(version) ||
    typeof version.of !== "function" ||
    typeof version.current !== "function" ||
    (version.refresh !== undefined && typeof version.refresh !== "function")
  ) {
    throw new Error(
      "session version must declare of and current functions, and refresh as a function when declared",
    );
  }
  return version;
}
