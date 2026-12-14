import { defineIsland } from "@kamski-js/frontend";
import { clearCsrfToken, isSafeReturnPath, readCsrfToken } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

const formControls = apiClient().form("POST /api/login");

export function LoginForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [signedIn, setSignedIn] = useState(() => readCsrfToken() !== null);
  const fields = formControls.fields;

  useEffect(() => {
    return formControls.bind(formRef.current as HTMLFormElement, {
      onError: (error) => {
        const client = apiClient();
        if (client.isDeclaredError("POST /api/login", error)) {
          setMessage(
            error.status === 429
              ? "Sign in failed. Too many attempts; wait a moment and try again."
              : "Sign in failed. Check your email and password.",
          );
          return;
        }
        setMessage("Sign in failed. Please try again.");
      },
      onSubmit: async (values) => {
        const output = await apiClient().request("POST /api/login", { body: values });
        const next = new URLSearchParams(globalThis.location.search).get("next");
        if (isSafeReturnPath(next)) {
          globalThis.location.assign(next);
          return;
        }
        setSignedIn(true);
        setMessage(`Signed in as ${output.name} (${output.role}).`);
      },
    });
  }, []);

  const signOut = async (): Promise<void> => {
    try {
      await apiClient().request("POST /api/logout");
    } catch {
      setMessage("Sign out failed on the server; your local token was cleared anyway.");
      clearCsrfToken();
      setSignedIn(false);
      return;
    }
    setSignedIn(false);
    setMessage("Signed out.");
  };

  return (
    <section>
      <form ref={formRef}>
        <p>
          <label>
            Email <input name={fields.email.name} type="email" />
          </label>
        </p>
        <p data-kamski-error-for={fields.email.errorFor} />
        <p>
          <label>
            Password <input name={fields.password.name} type="password" />
          </label>
        </p>
        <p data-kamski-error-for={fields.password.errorFor} />
        <button type="submit">Sign in</button>
      </form>
      {message !== "" ? <p role="status">{message}</p> : null}
      {signedIn ? (
        <button type="button" onClick={() => void signOut()}>
          Sign out
        </button>
      ) : null}
    </section>
  );
}

export default defineIsland(LoginForm, { trigger: "load" });
