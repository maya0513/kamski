import { defineIsland } from "@kamski-js/frontend";
import { bindForm, type FormValuesOf } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import type { EndpointMap } from "../.kamski/client.ts";
import { apiClient } from "../lib/api.ts";

type AppraisalValues = FormValuesOf<EndpointMap["POST /api/appraisals"]>;

interface AppraisalResult {
  id: string;
  photoName: string;
  photoSize: number;
}

export function AppraisalForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<AppraisalResult | null>(null);

  useEffect(() => {
    return bindForm<AppraisalValues>(formRef.current as HTMLFormElement, {
      onError: () => {
        setMessage("The appraisal could not be submitted. Please try again.");
      },
      onSubmit: async (values) => {
        const output = await apiClient().request("POST /api/appraisals", {
          body: {
            contact: values.contact,
            fossilName: values.fossilName,
            note: values.note,
            photo: values.photo,
            submitter: values.submitter,
          },
        });
        setResult(output);
        setMessage("");
      },
    });
  }, []);

  return (
    <section>
      <form ref={formRef}>
        <p>
          <label>
            Your name <input name="submitter" type="text" />
          </label>
        </p>
        <p data-kamski-error-for="submitter" />
        <p>
          <label>
            Contact (email) <input name="contact" type="text" />
          </label>
        </p>
        <p data-kamski-error-for="contact" />
        <p>
          <label>
            What do you think it is? <input name="fossilName" type="text" />
          </label>
        </p>
        <p data-kamski-error-for="fossilName" />
        <p>
          <label>
            Notes <input name="note" type="text" />
          </label>
        </p>
        <p data-kamski-error-for="note" />
        <p>
          <label>
            Photo (PNG or JPEG, up to 200 KB) <input name="photo" type="file" />
          </label>
        </p>
        <p data-kamski-error-for="photo" />
        <button type="submit">Request appraisal</button>
        {message !== "" ? <p role="alert">{message}</p> : null}
      </form>
      {result !== null ? (
        <p role="status">
          Received as {result.id}: {result.photoName} ({result.photoSize} bytes). We reply within
          five working days.
        </p>
      ) : null}
    </section>
  );
}

export default defineIsland(AppraisalForm, { trigger: "load" });
