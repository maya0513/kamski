import { defineIsland } from "@kamski-js/frontend";
import type { ApiCallOutput } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import type { EndpointMap } from "../.kamski/client.ts";
import { apiClient } from "../lib/api.ts";

const formControls = apiClient().form("POST /api/appraisals");

type AppraisalResult = ApiCallOutput<EndpointMap["POST /api/appraisals"]>;

export function AppraisalForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<AppraisalResult | null>(null);
  const fields = formControls.fields;

  useEffect(() => {
    return formControls.bind(formRef.current as HTMLFormElement, {
      onError: () => {
        setMessage("The appraisal could not be submitted. Please try again.");
      },
      onSubmit: async (values) => {
        const output = await apiClient().request("POST /api/appraisals", {
          body: {
            contact: values.contact,
            fossilName: values.fossilName,
            photo: values.photo,
            submitter: values.submitter,
            ...(values.note === undefined ? {} : { note: values.note }),
            ...(values.lengthCm === undefined || values.lengthCm === ""
              ? {}
              : { lengthCm: Number(values.lengthCm) }),
            ...(values.willingToLend === undefined ? {} : { willingToLend: true }),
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
            Your name <input name={fields.submitter.name} type="text" />
          </label>
        </p>
        <p data-kamski-error-for={fields.submitter.errorFor} />
        <p>
          <label>
            Contact (email) <input name={fields.contact.name} type="text" />
          </label>
        </p>
        <p data-kamski-error-for={fields.contact.errorFor} />
        <p>
          <label>
            What do you think it is? <input name={fields.fossilName.name} type="text" />
          </label>
        </p>
        <p data-kamski-error-for={fields.fossilName.errorFor} />
        <p>
          <label>
            Approximate length (cm, if you know it){" "}
            <input name={fields.lengthCm.name} type="number" min="0" step="0.1" />
          </label>
        </p>
        <p data-kamski-error-for={fields.lengthCm.errorFor} />
        <p>
          <label>
            Notes <input name={fields.note.name} type="text" />
          </label>
        </p>
        <p data-kamski-error-for={fields.note.errorFor} />
        <p>
          <label>
            Photo (PNG or JPEG, up to 200 KB) <input name={fields.photo.name} type="file" />
          </label>
        </p>
        <p data-kamski-error-for={fields.photo.errorFor} />
        <p>
          <label>
            <input name={fields.willingToLend.name} type="checkbox" /> I would be willing to lend it
            to the institute for display
          </label>
        </p>
        <p data-kamski-error-for={fields.willingToLend.errorFor} />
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
