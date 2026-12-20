import { definePage, type LoadContext, type PageProps } from "@kamski-js/frontend";
import PasswordResetConfirmForm from "../islands/PasswordResetConfirmForm.tsx";

export const page = definePage({
  load({ searchParams }: LoadContext) {
    return { token: searchParams.get("token") ?? "" };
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
