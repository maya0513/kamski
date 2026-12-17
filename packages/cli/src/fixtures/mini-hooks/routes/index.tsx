import { definePage } from "@kamski-js/frontend";

import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
render: "static",
load({ ctx }: { ctx: AppCtx }) {
  return { greeting: ctx.greeting };
},
});

export default function Home(props: { greeting: string }) {
  return <h1>hooks home: {props.greeting}</h1>;
}
