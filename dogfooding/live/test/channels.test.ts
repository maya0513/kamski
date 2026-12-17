import { describe, expect, it } from "vitest";
import { parseLastEventId, resumeFrom } from "../server/resume.ts";
import { makeApp } from "./test-helpers.ts";

async function readUntil(response: Response, needle: string): Promise<string> {
  if (response.body === null) {
    throw new Error("expected a streaming body");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes(needle)) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    text += decoder.decode(value, { stream: true });
  }
  await reader.cancel();
  return text;
}

function eventRequest(path: string, lastEventId?: string): Request {
  const request = new Request(`http://localhost${path}`);
  if (lastEventId !== undefined) {
    request.headers.set("last-event-id", lastEventId);
  }
  return request;
}

describe("resume parsing", () => {
  it("accepts a non-negative integer and ignores anything else", () => {
    expect(parseLastEventId("7")).toBe(7);
    expect(parseLastEventId("0")).toBe(0);
    expect(parseLastEventId(undefined)).toBe(0);
    expect(parseLastEventId("")).toBe(0);
    expect(parseLastEventId("-1")).toBe(0);
    expect(parseLastEventId("1.5")).toBe(0);
    expect(parseLastEventId("99999999999999999999")).toBe(0);
    expect(resumeFrom(undefined, 3)).toBe(3);
    expect(resumeFrom(9, 3)).toBe(9);
    expect(resumeFrom(2, 3)).toBe(3);
  });
});

describe("channel event streams", () => {
  it("replays a channel with ids and a retry hint, then heartbeats", async () => {
    const app = makeApp();
    const response = await app.dispatch(eventRequest("/api/channels/gate/events"));
    expect(response.status).toBe(200);
    const text = await readUntil(response, '"seq":6');
    expect(text).toContain("event: message");
    expect(text).toContain("id: 1");
    expect(text).toContain("retry: 2000");
    expect(text).toContain("North gate opens");
    expect(text).toContain("South gate is closed");
    expect(text).toContain("event: heartbeat");
    expect(text).toContain('"seq":5');
  });

  it("resumes after Last-Event-ID without replaying earlier messages", async () => {
    const app = makeApp();
    const response = await app.dispatch(eventRequest("/api/channels/safety/events", "2"));
    const text = await readUntil(response, "still listening");
    expect(text).not.toContain("Toolbox talk moved indoors");
    expect(text).not.toContain("exclusion zone");
    expect(text).toContain("New gloves");
    expect(text).toContain("id: 3");
    expect(text).toContain("retry: 2000");
  });

  it("resumes after the since query when it is ahead of the header", async () => {
    const app = makeApp();
    const response = await app.dispatch(eventRequest("/api/channels/weather/events?since=2", "1"));
    const text = await readUntil(response, "still listening");
    expect(text).not.toContain("Clear skies");
    expect(text).not.toContain("Wind from the northwest");
    expect(text).toContain("Rain expected");
  });

  it("ignores a malformed Last-Event-ID and replays from the start", async () => {
    const app = makeApp();
    const response = await app.dispatch(eventRequest("/api/channels/weather/events", "soon"));
    const text = await readUntil(response, "Clear skies");
    expect(text).toContain("id: 1");
  });

  it("heartbeats immediately when resumed past the end of a channel", async () => {
    const app = makeApp();
    const response = await app.dispatch(eventRequest("/api/channels/gate/events", "99"));
    const text = await readUntil(response, "still listening");
    expect(text).toContain("event: heartbeat");
    expect(text).toContain("retry: 2000");
    expect(text).toContain('"seq":100');
    expect(text).not.toContain("event: message");
  });

  it("rejects an unknown channel and a bad since value", async () => {
    const app = makeApp();
    expect((await app.dispatch(eventRequest("/api/channels/radio/events"))).status).toBe(400);
    expect((await app.dispatch(eventRequest("/api/channels/gate/events?since=-1"))).status).toBe(
      400,
    );
    expect((await app.dispatch(eventRequest("/api/board/events?since=abc"))).status).toBe(400);
  });

  it("drops the legacy channel mid-stream, then recovers on resume", async () => {
    const app = makeApp();
    const dropped = await app.dispatch(eventRequest("/api/channels/legacy/events"));
    if (dropped.body === null) {
      throw new Error("expected a streaming body");
    }
    const reader = dropped.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      text += decoder.decode(value, { stream: true });
    }
    expect(text).toContain("Legacy roster feed connected");
    expect(text).toContain("about to drop");
    expect(text).toContain("event: error");
    expect(text).toContain('"code":"stream_error"');
    expect(text).toContain("the event stream failed");
    expect(text).not.toContain("the legacy channel dropped");
    const resumed = await app.dispatch(eventRequest("/api/channels/legacy/events", "2"));
    const recovered = await readUntil(resumed, "still listening");
    expect(recovered).not.toContain("about to drop");
    expect(recovered).toContain("recovered after the drop");
  });

  it("resumes the board stream after Last-Event-ID", async () => {
    const app = makeApp();
    const response = await app.dispatch(eventRequest("/api/board/events", "5"));
    const text = await readUntil(response, "event: status");
    expect(text).toContain("id: 6");
    expect(text).toContain("retry: 3000");
    expect(text).toContain('"seq":6');
    expect(text).toContain('"seq":7');
  });
});

describe("board snapshot", () => {
  it("serves a plain-text snapshot as a download", async () => {
    const app = makeApp();
    const response = await app.dispatch(new Request("http://localhost/api/board/snapshot.txt"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(response.headers.get("content-disposition")).toContain("live-board-snapshot.txt");
    const text = await response.text();
    expect(text).toContain("Live Board snapshot");
    expect(text).toContain("North gate: 3 open tasks");
    expect(text).toContain("Crane 2 is back in service (Loading bay)");
  });
});
