import { defineIsland } from "@kamski-js/frontend";
import { bindForm, readCsrfToken, type FormValuesOf } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import type { EndpointMap } from "../.kamski/client.ts";
import { apiClient, clearCsrfCookie } from "../lib/api.ts";

type LoginValues = FormValuesOf<EndpointMap["POST /api/login"]>;

export function LoginForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [signedIn, setSignedIn] = useState(() => readCsrfToken() !== null);

  useEffect(() => {
    return bindForm<LoginValues>(formRef.current as HTMLFormElement, {
      onError: () => {
        setMessage("Sign in failed. Check your email and password.");
      },
      onSubmit: async (values) => {
        const output = await apiClient().request("POST /api/login", {
          body: {
            email: values.email,
            password: values.password,
          },
        });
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
      clearCsrfCookie();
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
