import { defineIsland } from "@kamski-js/frontend";
import { navigate } from "@kamski-js/frontend/client";
import { useEffect, useState } from "preact/hooks";
import { passkeySupported, signInWithPasskey } from "../lib/passkey.ts";

export function PasskeySignIn(props: { next?: string | undefined }) {
  const [supported, setSupported] = useState(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");

  useEffect(() => {
    setSupported(passkeySupported());
  }, []);

  if (!supported) {
    return null;
  }

  const signIn = async (): Promise<void> => {
    setBusy(true);
    setMessage("");
    try {
      await signInWithPasskey();
      navigate(props.next ?? "/account");
    } catch {
      setMessage("Passkey sign-in failed. Try again or use your password.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section>
      <p>
        <button disabled={busy} type="button" onClick={() => void signIn()}>
          Continue with a passkey
        </button>
      </p>
      {message !== "" ? <p role="status">{message}</p> : null}
    </section>
  );
}

export default defineIsland(PasskeySignIn, { trigger: "load" });
