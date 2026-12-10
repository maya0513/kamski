import { requireSession, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssr";

export async function load({ ctx, request }: LoadContext<AppCtx>) {
  const guard = await requireSession(ctx.sessions, request, "/login");
  if (!guard.ok) {
    return guard.redirect;
  }
  return {
    id: guard.session.data.userId,
    name: guard.session.data.name,
    role: guard.session.data.role,
  };
}

export default function Account(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Account</h1>
      <p>
        Signed in as {props.name} ({props.role}, {props.id}).
      </p>
      <p>
        <a href="/admin">Open the admin dashboard</a>
      </p>
    </main>
  );
}
