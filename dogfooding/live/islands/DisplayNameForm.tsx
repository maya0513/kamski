import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useRef, useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

const formControls = apiClient().form("POST /api/display-name");

export interface DisplayNameFormProps {
  initialName: string;
}

export function DisplayNameForm(props: DisplayNameFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const fields = formControls.fields;
  useEffect(() => {
    return formControls.bind(formRef.current, {
      onError: () => {
        setMessage("Could not save that display name.");
      },
      onSubmit: async (values) => {
        const { body: output } = await apiClient().request("POST /api/display-name", { body: values });
        setMessage(`Saved. The board will greet you as ${output.displayName}.`);
      },
    });
  }, []);
  return (
    <section>
      <h2>Your display name</h2>
      <form {...formControls.attrs} ref={formRef}>
        <label>
          Display name{" "}
          <input name={fields.displayName.name} type="text" value={props.initialName} />
        </label>
        <p data-kamski-error-for={fields.displayName.errorFor} />
        <button type="submit">Save display name</button>
      </form>
      {message !== "" ? <p role="status">{message}</p> : null}
    </section>
  );
}

export default defineIsland(DisplayNameForm, { trigger: "load" });
