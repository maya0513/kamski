import {
  definePage,
  optionalReturnPath,
  type LoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import LoginForm from "../islands/LoginForm.tsx";
import PasskeySignIn from "../islands/PasskeySignIn.tsx";
import type { AppCtx } from "../kamski.server.ts";
import { oauthMode } from "../server/auth-config.ts";
import { v } from "@kamski-js/validation";

export const page = definePage({
  searchParams: v.object({ next: v.optional(v.string()) }),
  load({
    ctx,
    searchParams,
  }: LoadContext<AppCtx, string, Record<never, never>, { next?: string }>) {
    return { next: optionalReturnPath(searchParams.next), oauth: oauthMode(ctx.env) };
  },
  render: "server",
});

export default function LoginPage(props: PageProps<typeof page>) {
  const oauthHref =
    props.next === undefined
      ? "/api/auth/oauth"
      : `/api/auth/oauth?returnTo=${encodeURIComponent(props.next)}`;
  return (
    <main>
      <h1>Sign in</h1>
      <p>
        Demo accounts (development defaults): admin@console.example (password "harbor-light",
        administrator), member@console.example (password "paper-plane", member), and
        viewer@console.example (password "window-seat", viewer).
      </p>
      <LoginForm next={props.next} />
      {props.oauth === "unavailable" ? null : (
        <p>
          <a href={oauthHref}>
            {props.oauth === "mock" ? "Sign in with OAuth (mock provider)" : "Sign in with OAuth"}
          </a>
        </p>
      )}
      <PasskeySignIn next={props.next} />
    </main>
  );
}
