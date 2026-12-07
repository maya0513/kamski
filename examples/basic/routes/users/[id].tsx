import { notFound } from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";

export const prerender = false;

export function load({ ctx, params }: { ctx: AppCtx; params: { id: string } }) {
  const user = ctx.users.get(params.id);
  return user === undefined ? notFound() : { name: user.name };
}

export default function User(props: { name: string; params: { id: string } }) {
  return (
    <main>
      <h1>user {props.params.id}</h1>
      <p>name: {props.name}（load が ctx から用意した）</p>
    </main>
  );
}
