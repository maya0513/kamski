import { definePage, AsyncBoundary, type LoadContext } from "@kamski-js/frontend";
import BoardFeed from "../islands/BoardFeed.tsx";
import EchoSocket from "../islands/EchoSocket.tsx";
import CompactPanel from "../islands/CompactPanel.tsx";
import DisplayNameForm from "../islands/DisplayNameForm.tsx";
import NoticePanel from "../islands/NoticePanel.tsx";
import StaticNote from "../islands/StaticNote.tsx";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  streaming: true,
  async load({ ctx, request }: LoadContext<AppCtx>): Promise<BoardProps> {
    const session = await ctx.sessions.readSession(request);
    return {
      displayName: session?.data.displayName ?? "",
      openTasks: ctx.zones.reduce((total, zone) => total + zone.openTasks, 0),
      zoneCount: ctx.zones.length,
    };
  },
});

export interface BoardProps {
  displayName: string;
  openTasks: number;
  zoneCount: number;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function SpotterSection() {
  await sleep(80);
  return <p>Three spotters are posted: one at each gate and one in the south yard.</p>;
}

export async function CookSection(): Promise<never> {
  await sleep(40);
  throw new Error("the kitchen roster is missing");
}

export function cookErrorFallback(error: unknown) {
  const detail = error instanceof Error ? error.message : "unknown error";
  return <p>The cook roster is unavailable ({detail}). Lunch is still at noon.</p>;
}

export async function RosterSection() {
  await sleep(600);
  return (
    <section>
      <h2>Crew on site</h2>
      <p>
        Twelve operators, three spotters, and one cook are on site today. This section is slow
        because the roster lives in a system from 1998.
      </p>
      <AsyncBoundary fallback={<p>Loading the spotter roster…</p>}>{SpotterSection}</AsyncBoundary>
      <AsyncBoundary errorFallback={cookErrorFallback} fallback={<p>Loading the cook roster…</p>}>
        {CookSection}
      </AsyncBoundary>
    </section>
  );
}

export async function ConditionsSection() {
  await sleep(120);
  return (
    <section>
      <h2>Site conditions</h2>
      <p>Clear, 21°C, wind from the northwest. A good day to move pallets.</p>
      <CompactPanel />
    </section>
  );
}

export async function LegacySection(): Promise<never> {
  await sleep(60);
  throw new Error("the legacy roster feed is offline");
}

export async function RecoverySection() {
  await sleep(30);
  return <p>The paper roster in the gatehouse is the backup until the feed returns.</p>;
}

export function legacyErrorFallback(error: unknown) {
  const detail = error instanceof Error ? error.message : "unknown error";
  return (
    <div>
      <p>The legacy feed is unavailable ({detail}). The board carries on without it.</p>
      <AsyncBoundary fallback={<p>Loading the backup roster…</p>}>{RecoverySection}</AsyncBoundary>
    </div>
  );
}

export default function BoardPage(props: BoardProps) {
  return (
    <main>
      <h1>Live Board</h1>
      {props.displayName !== "" ? (
        <p>Welcome back, {props.displayName}.</p>
      ) : (
        <p>Set a display name and the board will remember you on this device.</p>
      )}
      <p>
        The board covers {props.zoneCount} zones with {props.openTasks} open tasks. This page
        streams: slow sections arrive when they are ready.
      </p>
      <AsyncBoundary fallback={<p>Loading the crew roster…</p>}>{RosterSection}</AsyncBoundary>
      <AsyncBoundary fallback={<p>Loading site conditions…</p>}>{ConditionsSection}</AsyncBoundary>
      <AsyncBoundary errorFallback={legacyErrorFallback} fallback={<p>Loading the legacy feed…</p>}>
        {LegacySection}
      </AsyncBoundary>
      <BoardFeed />
      <EchoSocket />
      <DisplayNameForm initialName={props.displayName} />
      <NoticePanel note="The north gate closes at 18:00 this week. Photograph the seal before you lock up." />
      <StaticNote note="The printed roster hangs by the gatehouse door." />
      <p>
        <a href="/channels">Site channels</a> ·{" "}
        <a href="/api/board/snapshot.txt">Download the board snapshot</a>
      </p>
    </main>
  );
}
