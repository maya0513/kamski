import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useState } from "preact/hooks";
import type { Events } from "../.kamski/client.ts";
import { apiClient } from "../lib/api.ts";

type Discovery = Events["GET /api/dig/events"]["discovery"];

export function DigFeed() {
  const [events, setEvents] = useState<Discovery[]>([]);
  useEffect(() => {
    const subscription = apiClient().subscribe("GET /api/dig/events", {
      discovery: (data) => {
        setEvents((current) => [data, ...current].slice(0, 5));
      },
    });
    return () => {
      subscription.close();
    };
  }, []);
  return (
    <section>
      <h2>Finds, as they happen</h2>
      {events.length === 0 ? (
        <p>Listening to the dig radio…</p>
      ) : (
        <ul>
          {events.map((entry) => (
            <li key={`${entry.when}-${entry.find}`}>
              {entry.when}: {entry.find} ({entry.sector})
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default defineIsland(DigFeed, { trigger: "idle" });
