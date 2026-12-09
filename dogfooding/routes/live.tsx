import { AsyncBoundary, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";
import DigFeed from "../islands/DigFeed.tsx";
import DigRadio from "../islands/DigRadio.tsx";
import FieldNote from "../islands/FieldNote.tsx";

export const mode = "ssr";

export const streaming = true;

export function load({ ctx }: LoadContext<AppCtx>) {
  return { specimenCount: ctx.specimens.length };
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function CrewSection() {
  await sleep(800);
  return (
    <section>
      <h2>Crew on site</h2>
      <p>
        Six preparators, two geologists, and one cook are at Sector 7 today. This section is slow
        because the crew roster lives in a system from 1998.
      </p>
    </section>
  );
}

export async function WeatherSection() {
  await sleep(150);
  return (
    <section>
      <h2>Quarry weather</h2>
      <p>Clear, 24°C, wind from the northwest. A good digging day.</p>
    </section>
  );
}

export default function Live(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Live from Sector 7</h1>
      <p>
        The dig holds {props.specimenCount} catalogued specimens and counting. This page streams:
        slow sections arrive when they are ready.
      </p>
      <AsyncBoundary fallback={<p>Loading the crew roster…</p>}>{CrewSection}</AsyncBoundary>
      <AsyncBoundary fallback={<p>Loading quarry weather…</p>}>{WeatherSection}</AsyncBoundary>
      <DigFeed />
      <FieldNote note="The north trench hits the bonebed layer at 1.8 m. Photograph everything before touching anything." />
      <DigRadio />
    </main>
  );
}
