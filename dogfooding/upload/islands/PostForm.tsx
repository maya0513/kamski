import { defineIsland } from "@kamski-js/frontend";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Outputs } from "#kamski/client";
import { apiClient } from "../lib/api.ts";

const formControls = apiClient().form("POST /api/posts");

type PostResult = Outputs["POST /api/posts"];

export function PostForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<PostResult | null>(null);
  const fields = formControls.fields;

  useEffect(() => {
    return formControls.bind(formRef.current, {
      onError: () => {
        setMessage("The submission could not be sent. Sign in and try again.");
      },
      onSubmit: async (values) => {
        const { body: output } = await apiClient().request("POST /api/posts", { body: values });
        setResult(output);
        setMessage("");
      },
    });
  }, []);

  return (
    <section>
      <form {...formControls.attrs} ref={formRef}>
        <div data-kamski-error-summary />
        <p>
          <label>
            Title <input name={fields.title.name} type="text" />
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
            Caption (optional) <input name={fields.caption.name} type="text" />
          </label>
        </p>
        <p data-kamski-error-for={fields.caption.errorFor} />
        <p>
          <label>
            Edition size (optional, 1 to 1000){" "}
            <input name={fields.editionSize.name} type="number" min="1" max="1000" step="1" />
          </label>
        </p>
        <p data-kamski-error-for={fields.editionSize.errorFor} />
        <p>
          <label>
            Photo (PNG or JPEG, up to 900 KB) <input name={fields.photo.name} type="file" />
          </label>
        </p>
        <p data-kamski-error-for={fields.photo.errorFor} />
        <p>
          <label>
            <input name={fields.featured.name} type="checkbox" /> Consider this photo for the
            featured slot
          </label>
        </p>
        <p data-kamski-error-for={fields.featured.errorFor} />
        <button type="submit">Submit photo</button>
        {message !== "" ? <p role="alert">{message}</p> : null}
      </form>
      {result !== null ? (
        <p role="status">
          Received as {result.id}: {result.title} ({result.photoName}, {result.photoSize} bytes,{" "}
          {result.width}×{result.height}; thumbnail {result.thumbnailWidth}×{result.thumbnailHeight}
          ).
        </p>
      ) : null}
    </section>
  );
}

export default defineIsland(PostForm, { trigger: "load" });
