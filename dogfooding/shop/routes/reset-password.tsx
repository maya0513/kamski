import { definePage, type LoadContext, type PageProps } from "@kamski-js/frontend";
import PasswordResetConfirmForm from "../islands/PasswordResetConfirmForm.tsx";
import { v } from "@kamski-js/validation";

export const page = definePage({
  searchParams: v.object({ token: v.default(v.string(), "") }),
  load({ searchParams }: LoadContext<unknown, string, Record<never, never>, { token: string }>) {
    return { token: searchParams.token };
  },
  render: "server",
});

export default function ResetPasswordPage(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>Choose a new password</h1>
      {props.token === "" ? (
        <p>
          This page needs the reset link from your email.{" "}
          <a href="/forgot-password">Request a new link</a>
        </p>
      ) : (
        <PasswordResetConfirmForm token={props.token} />
      )}
    </main>
  );
}
