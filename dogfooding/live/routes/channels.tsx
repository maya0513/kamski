import { definePage } from "@kamski-js/frontend";

import ChannelFeed from "../islands/ChannelFeed.tsx";
import ShiftSummary from "../islands/ShiftSummary.tsx";

export const page = definePage({
  render: "server",
});

export default function ChannelsPage() {
  return (
    <main>
      <h1>Site channels</h1>
      <p>
        Each channel is its own server-sent event stream. Switch channels, drop the connection, or
        run the legacy drill: messages carry sequence numbers, and a reconnect resumes after the
        last one instead of replaying the channel.
      </p>
      <ChannelFeed />
      <ShiftSummary
        boardSerial={9007199254740993n}
        openedAt={new Date("2026-12-13T06:00:00.000Z")}
        tags={new Set(["gate", "safety", "weather"])}
        zoneTasks={
          new Map([
            ["North gate", 3],
            ["Loading bay", 5],
            ["South yard", 2],
            ["Workshop", 4],
          ])
        }
      />
    </main>
  );
}
