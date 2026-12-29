import { defineIsland } from "@kamski-js/frontend";
import { useSignInForm } from "@kamski-js/frontend/client";
import { apiClient } from "../lib/api.ts";

const formControls = apiClient().form("POST /api/login");

export function LoginForm(props: { next?: string | undefined }) {
  const { attrs, fields, formRef, message, signedIn, signingOut, signOut } = useSignInForm(
    formControls,
    (values) => apiClient().request("POST /api/login", { body: values }),
    {
      messages: {
        signedIn: (output) => `Signed in as ${output.body.name} (${output.body.role}).`,
        signInFailed: (error) => {
          const client = apiClient();
          if (client.isDeclaredError("POST /api/login", error)) {
            return error.status === 429
              ? "Sign in failed. Too many attempts; wait a moment and try again."
              : "Sign in failed. Check your email and password.";
          }
          return "Sign in failed. Please try again.";
        },
      },
      next: props.next,
      signOut: () => apiClient().request("POST /api/logout"),
    },
  );
  return (
    <section>
      <form {...attrs} ref={formRef}>
        <p>
          <label>
            Email <input autoComplete="email" name={fields.email.name} type={fields.email.type} />
          </label>
        </p>
        <p data-kamski-error-for={fields.email.errorFor} />
        <p>
          <label>
            Password
            <input autoComplete="current-password" name={fields.password.name} type="password" />
          </label>
        </p>
        <p data-kamski-error-for={fields.password.errorFor} />
        <button type="submit">Sign in</button>
      </form>
      {message !== "" ? <p role="status">{message}</p> : null}
      {signedIn ? (
        <button disabled={signingOut} type="button" onClick={() => void signOut()}>
          Sign out
        </button>
      ) : null}
    </section>
  );
}

export default defineIsland(LoginForm, { trigger: "load" });
