import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Outputs } from "#kamski/client";
import { apiClient } from "../lib/api.ts";

const formControls = apiClient().form("POST /api/posts/batch");

type BatchResult = Outputs["POST /api/posts/batch"];

export function BatchForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<BatchResult | null>(null);
  const fields = formControls.fields;
  useEffect(() => {
    return formControls.bind(formRef.current, {
      onError: () => {
        setMessage("The batch could not be sent. Sign in and check the files, then try again.");
      },
      onSubmit: async (values) => {
        const { body: output } = await apiClient().request("POST /api/posts/batch", { body: values });
        setResult(output);
        setMessage("");
      },
    });
  }, []);
  return (
    <section>
      <h2>Submit a batch</h2>
      <p>Up to four photos at once, each at most 400 KB and 800 KB in total.</p>
      <form {...formControls.attrs} ref={formRef}>
        <p>
          <label>
            Batch title <input name={fields.title.name} type="text" />
          </label>
        </p>
        <p data-kamski-error-for={fields.title.errorFor} />
        <p>
          <label>
            Photographer <input name={fields.photographer.name} type="text" />
          </label>
        </p>
        <p data-kamski-error-for={fields.photographer.errorFor} />
        <p>
          <label>
            Contact (email) <input name={fields.contact.name} type="text" />
          </label>
        </p>
        <p data-kamski-error-for={fields.contact.errorFor} />
        <p>
          <label>
            Photos (PNG or JPEG){" "}
            <input accept="image/png,image/jpeg" multiple name={fields.photos.name} type="file" />
          </label>
        </p>
        <p data-kamski-error-for={fields.photos.errorFor} />
        <button type="submit">Submit batch</button>
        {message !== "" ? <p role="alert">{message}</p> : null}
      </form>
      {result !== null ? (
        <div role="status">
          <p>
            Received {result.count} photos as {result.batchId} ({result.totalBytes} bytes).
          </p>
          <ul>
            {result.posts.map((post) => (
              <li key={post.id}>
                {post.id}: {post.photoName} ({post.width}×{post.height})
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

export default defineIsland(BatchForm, { trigger: "idle" });
