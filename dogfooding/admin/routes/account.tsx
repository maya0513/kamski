import { definePage, type LoadContext, type PageProps, redirect } from "@kamski-js/frontend";
import PasskeyRegister from "../islands/PasskeyRegister.tsx";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  render: "server",
  async load({ ctx, request }: LoadContext<AppCtx>) {
    const guard = await ctx.sessions.requireSession(request, ctx, "/login");
    if (!guard.ok) {
      return redirect(guard.redirectTo);
    }
    return {
      id: guard.session.data.userId,
      name: guard.session.data.name,
      role: guard.session.data.role,
    };
  },
});

export default function Account(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Account</h1>
      <p>
        Signed in as {props.name} ({props.role}, {props.id}).
      </p>
      <p>
        <a href="/admin">Open the admin dashboard</a>
      </p>
      <PasskeyRegister />
    </main>
  );
}
