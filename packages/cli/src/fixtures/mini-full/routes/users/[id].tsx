import { definePage, notFound } from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../../kamski.server.ts";

export const page = definePage({
render: "server",
params: v.object({ id: v.string() }),
load({ ctx, params }: { ctx: AppCtx; params: { id: string } }) {
  const user = ctx.users.get(params.id);
  return user === undefined ? notFound() : { name: user.name };
},
});

export default function User(props: { name: string; params: { id: string } }) {
  return (
    <p>
      full user {props.params.id} name {props.name}
    </p>
  );
}
