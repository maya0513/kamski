import { v } from "@kamski-js/validation";
import type { ConsoleRecord } from "./data.ts";

export const ifMatchHeaders = v.object({ "if-match": v.optional(v.string()) });

export const recordEtagHeader = {
  etag: {
    description: "The record version as a strong entity tag, for If-Match on the next write.",
    required: true,
  },
} as const;

export const versionConflictErrors = {
  404: v.object({ error: v.literal("record_not_found") }),
  412: {
    description: "The If-Match entity tag does not match the current record version.",
    headers: recordEtagHeader,
    schema: v.object({
      currentVersion: v.number({ int: true, min: 1 }),
      error: v.literal("version_conflict"),
    }),
  },
  428: {
    description: "The write carries no If-Match entity tag.",
    headers: recordEtagHeader,
    schema: v.object({
      currentVersion: v.number({ int: true, min: 1 }),
      error: v.literal("if_match_required"),
    }),
  },
} as const;

export function recordEtag(record: ConsoleRecord): string {
  return `"${record.id}-v${record.version}"`;
}

export function checkIfMatch(record: ConsoleRecord, ifMatch: string | undefined): Response | null {
  const etag = recordEtag(record);
  if (ifMatch === undefined) {
    return Response.json(
      { currentVersion: record.version, error: "if_match_required" },
      { headers: { etag }, status: 428 },
    );
  }
  const candidates = ifMatch.split(",").map((candidate) => candidate.trim());
  if (candidates.includes("*") || candidates.includes(etag)) {
    return null;
  }
  return Response.json(
    { currentVersion: record.version, error: "version_conflict" },
    { headers: { etag }, status: 412 },
  );
}

export function touchRecord(record: ConsoleRecord): void {
  record.version += 1;
  record.updatedAt = new Date().toISOString().slice(0, 10);
}
