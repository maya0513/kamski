import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useState } from "preact/hooks";
import { passkeySupported, registerPasskey } from "../lib/passkey.ts";

export function PasskeyRegister() {
  const [supported, setSupported] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");

  useEffect(() => {
    setSupported(passkeySupported());
  }, []);

  if (!supported) {
    return null;
  }

  const register = async (): Promise<void> => {
    setBusy(true);
    setMessage("");
    try {
      await registerPasskey();
      setMessage("Passkey registered. You can now sign in with it.");
    } catch {
      setMessage("Passkey registration failed. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <h2>Passkeys</h2>
      <p>
        <button disabled={busy} type="button" onClick={() => void register()}>
          Register a passkey
        </button>
      </p>
      {message !== "" ? <p role="status">{message}</p> : null}
    </section>
  );
}

export default defineIsland(PasskeyRegister, { trigger: "load" });
