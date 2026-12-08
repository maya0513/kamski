import { defineIsland } from "@kamski-js/frontend";
import { bindForm } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import { apiClient, clearCsrfToken, readCsrfToken, writeCsrfToken } from "../lib/api.ts";
import { textValue } from "../lib/form-values.ts";

export function LoginForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [signedIn, setSignedIn] = useState(() => readCsrfToken() !== null);

  useEffect(() => {
    return bindForm(formRef.current as HTMLFormElement, {
      onError: () => {
        setMessage("Sign in failed. Check your email and password.");
      },
      onSubmit: async (values) => {
        const output = await apiClient().request("POST /api/login", {
          body: {
            email: textValue(values, "email"),
            password: textValue(values, "password"),
          },
        });
        writeCsrfToken(output.csrf);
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
    clearCsrfToken();
    setSignedIn(false);
    setMessage("Signed out.");
  };

  return (
    <section>
      <form ref={formRef}>
        <p>
          <label>
            Email <input name="email" type="email" />
          </label>
        </p>
        <p data-kamski-error-for="email" />
        <p>
          <label>
            Password <input name="password" type="password" />
          </label>
        </p>
        <p data-kamski-error-for="password" />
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
