import {
  dedupeFingerprint,
  dedupeStoreKey,
  type JobDedupeRecord,
  type JobDedupeStore,
  type JobIdempotencyPolicy,
} from "./job-dedupe.ts";
import type { PreparedJobPayload } from "./job-payload.ts";
import type { EnqueueResult } from "./job-queue.ts";
import type { AnyJobsDeclaration } from "./jobs.ts";

export interface JobClaimRequest {
  id: string;
  idempotencyKey: string | null;
  name: string;
  now: number;
  prepared: PreparedJobPayload;
}

export type JobClaimOutcome =
  | { dedupeStoreKey: string | null; kind: "claimed" }
  | { kind: "duplicate"; result: EnqueueResult };

function policyOf(
  jobs: AnyJobsDeclaration<never>,
  request: JobClaimRequest,
): JobIdempotencyPolicy | null {
  const policy = jobs.idempotency(request.name);
  if (policy === null && request.idempotencyKey !== null) {
    throw new Error(
      `job "${request.name}" does not declare idempotency: remove idempotencyKey, or declare idempotency on the job so the key has declared retention`,
    );
  }
  if (policy !== null && request.idempotencyKey === null) {
    throw new Error(
      `job "${request.name}" declares idempotency: enqueue must supply idempotencyKey, the basis on which duplicates are dropped; id is only a correlation id`,
    );
  }
  return policy;
}

function duplicateResult(
  policy: JobIdempotencyPolicy,
  request: JobClaimRequest,
  record: JobDedupeRecord,
): EnqueueResult {
  const fingerprint = dedupeFingerprint(policy, request.name, request.prepared.canonical);
  if (record.fingerprint !== fingerprint && policy.onPayloadMismatch === "reject") {
    throw new Error(
      `job "${request.name}" idempotency key was already used with a different payload: the declared onPayloadMismatch is "reject", so the original job stands and this enqueue is refused`,
    );
  }
  return {
    id: record.id,
    idempotencyKey: request.idempotencyKey as string,
    kind: "duplicate",
  };
}

export async function existingJobDuplicate(
  jobs: AnyJobsDeclaration<never>,
  store: JobDedupeStore,
  request: JobClaimRequest,
): Promise<EnqueueResult | null> {
  const policy = policyOf(jobs, request);
  if (policy === null) {
    return null;
  }
  const record = await store.peek(
    dedupeStoreKey(policy, request.name, request.idempotencyKey as string),
    request.now,
  );
  return record === null ? null : duplicateResult(policy, request, record);
}

export async function claimJobEnqueue(
  jobs: AnyJobsDeclaration<never>,
  store: JobDedupeStore,
  request: JobClaimRequest,
): Promise<JobClaimOutcome> {
  const policy = policyOf(jobs, request);
  if (policy === null) {
    return { dedupeStoreKey: null, kind: "claimed" };
  }
  const storeKey = dedupeStoreKey(policy, request.name, request.idempotencyKey as string),
    claim = await store.claim(
      storeKey,
      {
        expiresAt: request.now + policy.retainPendingMs,
        fingerprint: dedupeFingerprint(policy, request.name, request.prepared.canonical),
        id: request.id,
      },
      request.now,
    );
  if (claim.kind === "duplicate") {
    return { kind: "duplicate", result: duplicateResult(policy, request, claim.record) };
  }
  return { dedupeStoreKey: storeKey, kind: "claimed" };
}

export function assertDedupeStoreDeclared(
  jobs: AnyJobsDeclaration<never>,
  transport: string,
): JobDedupeStore | null {
  const idempotent = jobs.names.filter((name) => jobs.idempotency(name) !== null);
  if (idempotent.length > 0 && jobs.dedupeStore === null) {
    throw new Error(
      `${transport} cannot deduplicate ${idempotent.map((name) => `job "${name}"`).join(", ")} without a dedupe store: declare dedupeStore in defineJobs, because this transport has no idempotency primitive and the key must not be silently ignored`,
    );
  }
  return jobs.dedupeStore;
}

export async function settleJobDedupe(args: {
  dedupeStoreKey: string | null;
  id: string;
  jobs: AnyJobsDeclaration<never>;
  name: string;
  outcome: "completed" | "dead";
  store: JobDedupeStore;
}): Promise<void> {
  if (args.dedupeStoreKey === null) {
    return;
  }
  const now = Date.now();
  if (args.outcome === "dead") {
    await args.store.release(args.dedupeStoreKey, args.id);
    return;
  }
  const policy = args.jobs.idempotency(args.name) as JobIdempotencyPolicy;
  await args.store.complete(args.dedupeStoreKey, args.id, now + policy.retainCompletedMs, now);
}

export function dedupeStoreKeyFor(
  jobs: AnyJobsDeclaration<never>,
  name: string,
  idempotencyKey: string | null,
): string | null {
  const policy = jobs.idempotency(name);
  if (policy === null || idempotencyKey === null) {
    return null;
  }
  return dedupeStoreKey(policy, name, idempotencyKey);
}
