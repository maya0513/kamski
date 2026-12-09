import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssg";

export function load({ ctx }: { ctx: AppCtx }) {
  return { greeting: ctx.greeting };
}

export default function Home(props: { greeting: string }) {
  return <h1>hooks home: {props.greeting}</h1>;
}
