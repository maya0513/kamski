import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useState } from "preact/hooks";
import type { Events } from "../.kamski/client.ts";
import { apiClient } from "../lib/api.ts";

type Update = Events["GET /api/board/events"]["update"];

export function BoardFeed() {
  const [events, setEvents] = useState<Update[]>([]);
  const [openTasks, setOpenTasks] = useState<number | null>(null);
  useEffect(() => {
    const subscription = apiClient().subscribe("GET /api/board/events", {
      status: (data) => {
        setOpenTasks(data.openTasks);
      },
      update: (data) => {
        setEvents((current) => [data, ...current].slice(0, 5));
      },
    });
    return () => {
      subscription.close();
    };
  }, []);
  return (
    <section>
      <h2>Board updates, as they happen</h2>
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
            <li key={`${entry.when}-${entry.message}`}>
              {entry.when}: {entry.message} ({entry.zone})
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default defineIsland(BoardFeed, { trigger: "idle" });
