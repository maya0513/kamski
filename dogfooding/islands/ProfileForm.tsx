import { defineIsland } from "@kamski-js/frontend";
import { bindForm, type FormValuesOf } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import type { EndpointMap } from "../.kamski/client.ts";
import { apiClient } from "../lib/api.ts";

type ProfileValues = FormValuesOf<EndpointMap["POST /api/profile"]>;

export interface ProfileFormProps {
  name: string;
}

export function ProfileForm(props: ProfileFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");

  useEffect(() => {
    return bindForm<ProfileValues>(formRef.current as HTMLFormElement, {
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
          Display name <input name="name" type="text" defaultValue={props.name} />
        </label>
      </p>
      <p data-kamski-error-for="name" />
      <button type="submit">Save profile</button>
      {message !== "" ? <p role="status">{message}</p> : null}
    </form>
  );
}

export default defineIsland(ProfileForm, { trigger: "load" });
