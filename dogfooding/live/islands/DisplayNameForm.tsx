import { defineIsland } from "@kamski-js/frontend";
import { useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

export interface DisplayNameFormProps {
  initialName: string;
}

export function DisplayNameForm(props: DisplayNameFormProps) {
  const [name, setName] = useState(props.initialName);
  const [message, setMessage] = useState("");
  const save = async (event: Event): Promise<void> => {
    event.preventDefault();
    try {
      const output = await apiClient().request("POST /api/display-name", {
        body: { displayName: name },
      });
      setMessage(`Saved. The board will greet you as ${output.displayName}.`);
    } catch {
      setMessage("Could not save that display name.");
    }
  };
  return (
    <section>
      <h2>Your display name</h2>
      <form
        onSubmit={(event) => {
          void save(event);
        }}
      >
        <label>
          Display name{" "}
          <input
            name="displayName"
            onInput={(event) => setName((event.target as HTMLInputElement).value)}
            type="text"
            value={name}
          />
        </label>
        <button type="submit">Save display name</button>
      </form>
      {message !== "" ? <p role="status">{message}</p> : null}
    </section>
  );
}

export default defineIsland(DisplayNameForm, { trigger: "load" });
