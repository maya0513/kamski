import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

export function PasswordResetRequestForm() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");

  const request = async (): Promise<void> => {
    try {
      await apiClient().request("POST /api/password-reset/request", { body: { email } });
      setMessage("If an account exists for that email, a reset link is on its way.");
    } catch {
      setMessage("The request could not be sent. Wait a moment and try again.");
    }
  };

  return (
    <section>
      <p>
        <label>
          Email{" "}
          <input
            autoComplete="email"
            name="email"
            type="email"
            value={email}
            onInput={(event) => setEmail((event.target as HTMLInputElement).value)}
          />
        </label>{" "}
        <button type="button" onClick={() => void request()}>
          Email me a reset link
        </button>
      </p>
      {message !== "" ? <p role="status">{message}</p> : null}
    </section>
  );
}

export default defineIsland(PasswordResetRequestForm, { trigger: "load" });
