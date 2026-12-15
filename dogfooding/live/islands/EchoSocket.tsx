import { useSignal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { defineIsland } from "@kamski-js/frontend";
import { createClient } from "#kamski/client";

function EchoSocket() {
  const messages = useSignal<string[]>([]);
  const draft = useSignal("");
  const connection = useRef<{ send(message: { text: string }): void; close(): void } | null>(
    null,
  );
  useEffect(() => {
    const client = createClient();
    const socket = client.socket("GET /api/echo", {
      onMessage: (message) => {
        messages.value = [...messages.value, message.text];
      },
    });
    connection.current = socket;
    return () => {
      socket.close();
    };
  }, []);
  return (
    <section aria-label="Echo socket">
      <h2>Echo socket</h2>
      <ul>
        {messages.value.map((message, index) => (
          <li key={index}>{message}</li>
        ))}
      </ul>
      <label>
        Message{" "}
        <input
          value={draft.value}
          onInput={(event) => {
            draft.value = (event.target as HTMLInputElement).value;
          }}
        />
      </label>{" "}
      <button
        type="button"
        onClick={() => {
          connection.current?.send({ text: draft.value });
        }}
      >
        Send
      </button>
    </section>
  );
}

export default defineIsland(EchoSocket, { trigger: "load" });
