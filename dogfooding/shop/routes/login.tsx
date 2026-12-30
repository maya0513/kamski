import {
  definePage,
  optionalReturnPath,
  type LoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import LoginForm from "../islands/LoginForm.tsx";
import { v } from "@kamski-js/validation";

export const page = definePage({
  searchParams: v.object({ next: v.optional(v.string()) }),
  load({ searchParams }: LoadContext<unknown, string, Record<never, never>, { next?: string }>) {
    return { next: optionalReturnPath(searchParams.next) };
  },
  render: "server",
});

export default function LoginPage(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Sign in</h1>
      <p>
        Demo accounts (development defaults): mina@corner-shop.example (password "awning",
        administrator) and ren@corner-shop.example (password "basket", member).
      </p>
      <LoginForm next={props.next} />
      <p>
        <a href="/forgot-password">Forgot your password?</a>
      </p>
    </main>
  );
}
