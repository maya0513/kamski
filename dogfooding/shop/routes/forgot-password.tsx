import { definePage } from "@kamski-js/frontend";
import PasswordResetRequestForm from "../islands/PasswordResetRequestForm.tsx";

export const page = definePage({ render: "server" });

export default function ForgotPasswordPage() {
  return (
    <main>
      <h1>Forgot your password?</h1>
      <p>Enter your account email and we will send a link to choose a new password.</p>
      <PasswordResetRequestForm />
      <p>
        <a href="/login">Back to sign in</a>
      </p>
    </main>
  );
}
