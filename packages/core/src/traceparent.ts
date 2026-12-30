const TRACEPARENT =
  /^(?<version>[0-9a-f]{2})-(?<traceId>[0-9a-f]{32})-(?<parentSpanId>[0-9a-f]{16})-(?<flags>[0-9a-f]{2})(?<extra>-.*)?$/u;
const ZERO_TRACE_ID = "0".repeat(32);
const ZERO_SPAN_ID = "0".repeat(16);

function randomHex(bytes: number): string {
  for (;;) {
    const values = crypto.getRandomValues(new Uint8Array(bytes));
    if (values.some((value) => value !== 0)) {
      return [...values].map((value) => value.toString(16).padStart(2, "0")).join("");
    }
  }
}

export function newTraceId(): string {
  return randomHex(16);
}

export function newSpanId(): string {
  return randomHex(8);
}

export interface ParsedTraceparent {
  parentSpanId: string;
  sampled: boolean;
  traceId: string;
}

export function parseTraceparent(value: string | null): ParsedTraceparent | "invalid" | null {
  if (value === null) {
    return null;
  }
  const match = TRACEPARENT.exec(value);
  if (match?.groups === undefined) {
    return "invalid";
  }
  const { extra, flags, parentSpanId, traceId, version } = match.groups as {
    extra?: string;
    flags: string;
    parentSpanId: string;
    traceId: string;
    version: string;
  };
  if (
    version === "ff" ||
    traceId === ZERO_TRACE_ID ||
    parentSpanId === ZERO_SPAN_ID ||
    (version === "00" && extra !== undefined)
  ) {
    return "invalid";
  }
  return {
    parentSpanId,
    sampled: "13579bdf".includes(flags.charAt(1)),
    traceId,
  };
}

export function formatTraceparent(traceId: string, spanId: string, sampled: boolean): string {
  return `00-${traceId}-${spanId}-${sampled ? "01" : "00"}`;
}

export interface TraceContext {
  invalidTraceparent: boolean;
  parentSpanId: string | null;
  sampled: boolean;
  spanId: string;
  traceId: string;
}

export function traceContextOf(incoming: string | null): TraceContext {
  const parsed = parseTraceparent(incoming);
  if (parsed === null || parsed === "invalid") {
    return {
      invalidTraceparent: parsed === "invalid",
      parentSpanId: null,
      sampled: true,
      spanId: newSpanId(),
      traceId: newTraceId(),
    };
  }
  return {
    invalidTraceparent: false,
    parentSpanId: parsed.parentSpanId,
    sampled: parsed.sampled,
    spanId: newSpanId(),
    traceId: parsed.traceId,
  };
}
