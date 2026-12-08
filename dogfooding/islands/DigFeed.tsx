import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useState } from "preact/hooks";

interface Discovery {
  find: string;
  sector: string;
  when: string;
}

export function DigFeed() {
  const [events, setEvents] = useState<Discovery[]>([]);
  useEffect(() => {
    const source = new EventSource("/api/dig/events");
    const onDiscovery = (event: MessageEvent<string>): void => {
      const parsed = JSON.parse(event.data) as Discovery;
      setEvents((current) => [parsed, ...current].slice(0, 5));
    };
    source.addEventListener("discovery", onDiscovery);
    return () => {
      source.close();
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
