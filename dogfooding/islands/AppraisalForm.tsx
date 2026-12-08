import { defineIsland } from "@kamski-js/frontend";
import { bindForm, ValidationError, type ValidationIssue } from "@kamski-js/frontend/client";
import { useEffect, useRef, useState } from "preact/hooks";
import { entryValue } from "../lib/form-values.ts";

interface AppraisalResult {
  id: string;
  photoName: string;
  photoSize: number;
}

function isValidationFailure(
  body: unknown,
): body is { error: "validation_failed"; issues: ValidationIssue[] } {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const record = body as Record<string, unknown>;
  return record.error === "validation_failed" && Array.isArray(record.issues);
}

export function AppraisalForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<AppraisalResult | null>(null);

  useEffect(() => {
    return bindForm(formRef.current as HTMLFormElement, {
      onError: () => {
        setMessage("The appraisal could not be submitted. Please try again.");
      },
      onSubmit: async (values) => {
        const data = new FormData();
        data.set("submitter", entryValue(values, "submitter"));
        data.set("contact", entryValue(values, "contact"));
        data.set("fossilName", entryValue(values, "fossilName"));
        data.set("note", entryValue(values, "note"));
        data.set("photo", entryValue(values, "photo"));
        const response = await fetch("/api/appraisals", { body: data, method: "POST" });
        const body: unknown = await response.json().catch(() => null);
        if (response.status === 400 && isValidationFailure(body)) {
          throw new ValidationError(body.issues, body);
        }
        if (!response.ok) {
          throw new Error(`appraisal upload failed with status ${response.status}`);
        }
        setResult(body as AppraisalResult);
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
