import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Events } from "../.kamski/client.ts";
import { apiClient } from "../lib/api.ts";

type Update = Events["GET /api/board/events"]["update"];

export function BoardFeed() {
  const [events, setEvents] = useState<Update[]>([]);
  const [openTasks, setOpenTasks] = useState<number | null>(null);
  const [connection, setConnection] = useState("connecting");
  const [reconnects, setReconnects] = useState(0);
  const lastSeq = useRef(0);
  useEffect(() => {
    const subscription = apiClient().subscribe(
      "GET /api/board/events",
      {
        onError: () => {
          setConnection("connection lost; the browser will retry");
        },
        status: (data) => {
          if (data.seq <= lastSeq.current) {
            return;
          }
          lastSeq.current = data.seq;
          setConnection("live");
          setOpenTasks(data.openTasks);
        },
        update: (data) => {
          if (data.seq <= lastSeq.current) {
            return;
          }
          lastSeq.current = data.seq;
          setConnection("live");
          setEvents((current) => [data, ...current].slice(0, 5));
        },
      },
      { query: { since: String(lastSeq.current) } },
    );
    return () => {
      subscription.close();
    };
  }, [reconnects]);
  return (
    <section>
      <h2>Board updates, as they happen</h2>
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
      <button
        type="button"
        onClick={() => {
          setConnection("reconnecting");
          setReconnects((current) => current + 1);
        }}
      >
        Reconnect from the last event
      </button>
    </section>
  );
}

export default defineIsland(BoardFeed, { trigger: "idle" });
