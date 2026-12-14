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
        Demo accounts (development defaults): mina@corner-shop.example (password "awning",
        administrator) and ren@corner-shop.example (password "basket", member).
      </p>
      <LoginForm next={props.next} />
    </main>
  );
}
