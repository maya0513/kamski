import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useRef, useState } from "preact/hooks";
import { apiClient } from "../lib/api.ts";

const formControls = apiClient().form("POST /api/profile");

export interface ProfileFormProps {
  name: string;
}

export function ProfileForm(props: ProfileFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const fields = formControls.fields;

  useEffect(() => {
    return formControls.bind(formRef.current as HTMLFormElement, {
      onError: () => {
        setMessage("Could not save your profile.");
      },
      onSuccess: () => {
        setMessage("Profile saved.");
      },
      onSubmit: async (values) => {
        await apiClient().request("POST /api/profile", {
          body: { name: values.name },
        });
      },
    });
  }, []);

  return (
    <form ref={formRef}>
      <p>
        <label>
          Display name <input name={fields.name.name} type="text" defaultValue={props.name} />
        </label>
      </p>
      <p data-kamski-error-for={fields.name.errorFor} />
      <button type="submit">Save profile</button>
      {message !== "" ? <p role="status">{message}</p> : null}
    </form>
  );
}

export default defineIsland(ProfileForm, { trigger: "load" });
