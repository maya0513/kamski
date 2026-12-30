import type {
  Logger,
  LogRecord,
  MemoryLogger,
  MemoryMetrics,
  MemoryTracer,
  MetricLabels,
  MetricSample,
  Span,
  SpanAttributes,
  SpanContext,
  FinishedSpan,
} from "./observability.ts";

export function createMemoryLogger(): MemoryLogger {
  const records: LogRecord[] = [];
  return {
    records,
    clear(): void {
      records.length = 0;
    },
    log(record: LogRecord): void {
      records.push({ ...record });
    },
  };
}

export function createJsonLogger(write: (line: string) => void): Logger {
  return {
    log(record: LogRecord): void {
      write(JSON.stringify(record));
    },
  };
}

function metricKey(name: string, labels: MetricLabels): string {
  return `${name}\0${Object.entries(labels)
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("\0")}`;
}

export function createMemoryMetrics(): MemoryMetrics {
  const counters = new Map<string, MetricSample>();
  const observations: MetricSample[] = [];
  return {
    clear(): void {
      counters.clear();
      observations.length = 0;
    },
    increment(name: string, labels: MetricLabels = {}): void {
      const key = metricKey(name, labels);
      const existing = counters.get(key);
      if (existing === undefined) {
        counters.set(key, { labels: { ...labels }, name, value: 1 });
      } else {
        existing.value += 1;
      }
    },
    observe(name: string, value: number, labels: MetricLabels = {}): void {
      observations.push({ labels: { ...labels }, name, value });
    },
    snapshot(): { counters: MetricSample[]; observations: MetricSample[] } {
      return {
        counters: [...counters.values()].map((sample) => ({
          labels: { ...sample.labels },
          name: sample.name,
          value: sample.value,
        })),
        observations: observations.map((sample) => ({
          labels: { ...sample.labels },
          name: sample.name,
          value: sample.value,
        })),
      };
    },
  };
}

export function createMemoryTracer(): MemoryTracer {
  const spans: FinishedSpan[] = [];
  return {
    spans,
    clear(): void {
      spans.length = 0;
    },
    startSpan(name: string, attributes: SpanAttributes = {}, context?: SpanContext): Span {
      let ended = false;
      return {
        end(endAttributes: SpanAttributes = {}): void {
          if (ended) {
            return;
          }
          ended = true;
          spans.push({
            attributes: { ...attributes, ...endAttributes },
            name,
            ...(context === undefined
              ? {}
              : {
                  parentSpanId: context.parentSpanId,
                  spanId: context.spanId,
                  traceId: context.traceId,
                }),
          });
        },
      };
    },
  };
}
