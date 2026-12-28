import type { JobDedupeStore } from "./job-dedupe.ts";
import type { AnyJobsDeclaration } from "./jobs.ts";

const DEFAULT_OCCURRENCE_RETAIN_MS = 2_592_000_000;
const DEFAULT_ACTIVE_RETAIN_MS = 3_600_000;

export function assertDedupeStoreDeclared(jobs: AnyJobsDeclaration, where: string): void {
  if (jobs.dedupeStore !== null) {
    return;
  }
  const idempotent = jobs.names.filter((name) => jobs.idempotency(name) !== null);
  if (idempotent.length === 0) {
    return;
  }
  const listed = idempotent.map((name) => `job "${name}"`).join(", ");
  throw new Error(
    `${where} cannot deduplicate ${listed} without a dedupe store: declare dedupeStore in defineJobs, because this transport has no idempotency primitive and the key must not be silently ignored`,
  );
}

export interface ScheduledClaim {
  activeKey: string | null;
  kind: "claimed" | "duplicate" | "skipped-overlap";
  occurrenceKey: string | null;
}

export function occurrenceClaimKey(scheduleId: string, occurrenceId: string): string {
  return `schedule\0${scheduleId}\0occurrence\0${occurrenceId}`;
}

export function activeClaimKey(scheduleId: string): string {
  return `schedule\0${scheduleId}\0active`;
}

export async function claimScheduledOccurrence(args: {
  dedupeOccurrence: boolean;
  jobName: string;
  jobs: AnyJobsDeclaration;
  occurrenceId: string;
  overlap: "allow" | "skip";
  scheduleId: string;
}): Promise<ScheduledClaim> {
  const store = args.jobs.dedupeStore;
  if (!args.dedupeOccurrence || store === null) {
    return { activeKey: null, kind: "claimed", occurrenceKey: null };
  }
  const now = Date.now();
  const policy = args.jobs.idempotency(args.jobName);
  const occurrenceKey = occurrenceClaimKey(args.scheduleId, args.occurrenceId);
  const claimed = await store.claim(
    occurrenceKey,
    {
      expiresAt: now + (policy?.retainPendingMs ?? DEFAULT_OCCURRENCE_RETAIN_MS),
      fingerprint: args.occurrenceId,
      id: args.occurrenceId,
    },
    now,
  );
  if (claimed.kind !== "claimed") {
    return { activeKey: null, kind: "duplicate", occurrenceKey };
  }
  if (args.overlap !== "skip") {
    return { activeKey: null, kind: "claimed", occurrenceKey };
  }
  const activeKey = activeClaimKey(args.scheduleId);
  const active = await store.claim(
    activeKey,
    {
      expiresAt: now + (policy?.retainPendingMs ?? DEFAULT_ACTIVE_RETAIN_MS),
      fingerprint: args.scheduleId,
      id: args.occurrenceId,
    },
    now,
  );
  if (active.kind !== "claimed") {
    await store.release(occurrenceKey, args.occurrenceId);
    return { activeKey, kind: "skipped-overlap", occurrenceKey };
  }
  return { activeKey, kind: "claimed", occurrenceKey };
}

export async function releaseScheduledClaims(
  jobs: AnyJobsDeclaration,
  claim: { activeKey: string | null; occurrenceId: string; occurrenceKey: string | null },
): Promise<void> {
  const store = jobs.dedupeStore;
  if (store === null) {
    return;
  }
  if (claim.occurrenceKey !== null) {
    await store.release(claim.occurrenceKey, claim.occurrenceId);
  }
  if (claim.activeKey !== null) {
    await store.release(claim.activeKey, claim.occurrenceId);
  }
}

export async function settleScheduledOccurrence(args: {
  jobName: string;
  jobs: AnyJobsDeclaration;
  occurrenceId: string;
  outcome: "completed" | "dead";
  scheduleId: string;
}): Promise<void> {
  const store = args.jobs.dedupeStore;
  if (store === null) {
    return;
  }
  const now = Date.now();
  const occurrenceKey = occurrenceClaimKey(args.scheduleId, args.occurrenceId);
  if (args.outcome === "completed") {
    const policy = args.jobs.idempotency(args.jobName);
    await store.complete(
      occurrenceKey,
      args.occurrenceId,
      now + (policy?.retainCompletedMs ?? DEFAULT_OCCURRENCE_RETAIN_MS),
      now,
    );
  } else {
    await store.release(occurrenceKey, args.occurrenceId);
  }
  await store.release(activeClaimKey(args.scheduleId), args.occurrenceId);
}

export async function settleJobDedupe(args: {
  dedupeStoreKey: string | null;
  id: string;
  jobs: AnyJobsDeclaration;
  name: string;
  outcome: "completed" | "dead";
  store: JobDedupeStore | null;
}): Promise<void> {
  if (args.store === null || args.dedupeStoreKey === null) {
    return;
  }
  if (args.outcome === "dead") {
    await args.store.release(args.dedupeStoreKey, args.id);
    return;
  }
  const policy = args.jobs.idempotency(args.name);
  const now = Date.now();
  await args.store.complete(
    args.dedupeStoreKey,
    args.id,
    now + (policy?.retainCompletedMs ?? 0),
    now,
  );
}
