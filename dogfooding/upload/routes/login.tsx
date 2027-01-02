import {
  definePage,
  optionalReturnPath,
  type LoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import { v } from "@kamski-js/validation";
import LoginForm from "../islands/LoginForm.tsx";

export const page = definePage({
  render: "server",
  searchParams: v.object({ next: v.optional(v.string()) }),
  load({ searchParams }: LoadContext<unknown, string, Record<never, never>, { next?: string }>) {
    return { next: optionalReturnPath(searchParams.next) };
  },
});

export default function LoginPage(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Sign in</h1>
      <p>
        Demo accounts (development defaults): editor@photodesk.example (password "darkroom", editor)
        and contributor@photodesk.example (password "aperture", member).
      </p>
      <LoginForm next={props.next} />
    </main>
  );
}
