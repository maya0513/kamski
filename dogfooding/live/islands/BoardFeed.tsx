import { defineIsland } from "@kamski-js/frontend";
import { isApiEventParseError } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Events } from "#kamski/client";
import { useClientEnv } from "#kamski/env";
import { apiClient } from "../lib/api.ts";

type Update = Events["GET /api/board/events"]["update"];

export function BoardFeed() {
  const { BOARD_MAX_EVENTS: maxEvents, BOARD_SHOW_RECONNECT: showReconnect } = useClientEnv();
  const [events, setEvents] = useState<Update[]>([]);
  const [openTasks, setOpenTasks] = useState<number | null>(null);
  const [connection, setConnection] = useState("connecting");
  const [reconnects, setReconnects] = useState(0);
  const lastSeq = useRef(0);
  useEffect(() => {
    let active = true;
    const subscription = apiClient().subscribe(
      "GET /api/board/events",
      {
        onError: (error) => {
          if (active) {
            setConnection(
              isApiEventParseError(error)
                ? `dropped a malformed ${error.event} event; the stream is still open`
                : "connection lost; the browser will retry",
            );
          }
        },
        status: (data) => {
          if (!active || data.seq <= lastSeq.current) {
            return;
          }
          lastSeq.current = data.seq;
          setConnection("live");
          setOpenTasks(data.openTasks);
        },
        update: (data) => {
          if (!active || data.seq <= lastSeq.current) {
            return;
          }
          lastSeq.current = data.seq;
          setConnection("live");
          setEvents((current) => [data, ...current].slice(0, maxEvents));
        },
      },
      { query: { since: String(lastSeq.current) } },
    );
    return () => {
      active = false;
      subscription.close();
    };
  }, [maxEvents, reconnects]);
  return (
    <section>
      <h2>Board updates, as they happen (latest {maxEvents})</h2>
      <p>Connection: {connection}.</p>
      {openTasks === null ? (
        <p>Waiting for the board status…</p>
      ) : (
        <p>{openTasks} open tasks across the site.</p>
      )}
      {events.length === 0 ? (
        <p>Listening to the board…</p>
      ) : (
        <ul>
          {events.map((entry) => (
            <li key={entry.seq}>
              #{entry.seq} {entry.when}: {entry.message} ({entry.zone})
            </li>
          ))}
        </ul>
      )}
      {showReconnect ? (
        <button
          type="button"
          onClick={() => {
            setConnection("reconnecting");
            setReconnects((current) => current + 1);
          }}
        >
          Reconnect from the last event
        </button>
      ) : null}
    </section>
  );
}

export default defineIsland(BoardFeed, { trigger: "idle" });
