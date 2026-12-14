import { defineIsland } from "@kamski-js/frontend";
import { clearCsrfToken, navigate, readCsrfToken } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import { csrfCookieName } from "../.kamski/client.ts";
import { apiClient } from "../lib/api.ts";

const formControls = apiClient().form("POST /api/login");

export function LoginForm(props: { next?: string }) {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [signedIn, setSignedIn] = useState(() => readCsrfToken(csrfCookieName) !== null);
  const fields = formControls.fields;

  useEffect(() => {
    return formControls.bind(formRef.current, {
      onError: () => {
        setMessage("Sign in failed. Check your email and password.");
      },
      onSubmit: async (values) => {
        const output = await apiClient().request("POST /api/login", { body: values });
        if (props.next !== undefined && props.next !== "") {
          navigate(props.next);
          return;
        }
        setSignedIn(true);
        setMessage(`Signed in as ${output.name} (${output.role}).`);
      },
    });
  }, [props.next]);

  const signOut = async (): Promise<void> => {
    try {
      await apiClient().request("POST /api/logout");
    } catch {
      setMessage("Sign out failed on the server; your local token was cleared anyway.");
      clearCsrfToken(csrfCookieName);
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
