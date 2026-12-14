import {
  definePage,
  isSafeReturnPath,
  type LoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import LoginForm from "../islands/LoginForm.tsx";

export const page = definePage({
  load({ searchParams }: LoadContext) {
    const next = searchParams.get("next");
    return { next: isSafeReturnPath(next) ? next : "" };
  },
  render: "server",
});

export default function LoginPage(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Sign in</h1>
      <p>
        Demo accounts (development defaults): admin@console.example (password "harbor-light",
        administrator), member@console.example (password "paper-plane", member), and
        viewer@console.example (password "window-seat", viewer).
      </p>
      <LoginForm next={props.next} />
    </main>
  );
}
