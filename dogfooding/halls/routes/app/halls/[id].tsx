import {
  Image,
  definePage,
  notFound,
  signInPath,
  type ClientLoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import { isUnauthorized, navigate } from "@kamski-js/frontend/client";
import type { RouteParams } from "@kamski-js/frontend/routes";
import { useEffect, useRef, useState } from "preact/hooks";
import { localizedPath, t, type Locale } from "#kamski/i18n";
import { apiClient } from "../../../lib/api.ts";
import { v } from "@kamski-js/validation";

const formControls = apiClient().form("POST /api/bookings");

export const page = definePage({
  params: v.object({ id: v.string() }),
  load: async ({ locale, params }: ClientLoadContext<Locale, RouteParams<"/app/halls/[id]">>) => {
    const id = params.id;
    const client = apiClient();
    try {
      const { body: hall } = await client.request("GET /api/halls/[id]", {
        params: { id },
      });
      return { hall, locale };
    } catch (error) {
      if (client.isDeclaredError("GET /api/halls/[id]", error)) {
        return notFound();
      }
      throw error;
    }
  },
  render: "client",
  sitemap: ["/app/halls/willow", "/app/halls/cedar", "/app/halls/maple"],
  title: (props) => props.hall.name,
});

export default function HallDetail(props: PageProps<typeof page>) {
  const locale = props.locale,
    formRef = useRef<HTMLFormElement>(null),
    [message, setMessage] = useState(""),
    [expired, setExpired] = useState(false),
    fields = formControls.fields;
  useEffect(
    () =>
      formControls.bind(formRef.current, {
        externalFields: ["hallId"],
        onError: (error) => {
          const client = apiClient();
          if (isUnauthorized(error)) {
            setExpired(true);
            setMessage(t(locale, "sessionExpired"));
          } else if (client.isDeclaredError("POST /api/bookings", error) && error.status === 409) {
            setMessage(t(locale, "slotTaken"));
          } else if (client.isDeclaredError("POST /api/bookings", error)) {
            setMessage(t(locale, "notFoundBody"));
          } else {
            setMessage(t(locale, "loadFailed"));
          }
        },
        onSubmit: async (values) => {
          const { body: booking } = await apiClient().request("POST /api/bookings", {
            body: {
              date: values.date,
              hallId: props.hall.id,
              purpose: values.purpose,
              slot: values.slot as "afternoon" | "evening" | "morning",
            },
          });
          navigate(localizedPath(`/app/bookings/${booking.id}`, locale));
        },
      }),
    [locale, props.hall.id],
  );
  return (
    <main>
      <h1>{props.hall.name}</h1>
      <Image
        alt={props.hall.name}
        loading="eager"
        sizes="(max-width: 600px) 100vw, 600px"
        src="halls.png"
      />
      <p>
        {t(locale, "capacity")} {props.hall.capacity}; {t(locale, "equipment")}:{" "}
        {props.hall.equipment.join(", ")}
      </p>
      <form {...formControls.attrs} ref={formRef}>
        <label>
          {t(locale, "bookingDate")}
          <input defaultValue="2027-01-09" name={fields.date.name} type="date" />
        </label>
        <p data-kamski-error-for={fields.date.errorFor} />
        <label>
          {t(locale, "bookingSlot")}
          <select defaultValue="morning" name={fields.slot.name}>
            <option value="morning">morning</option>
            <option value="afternoon">afternoon</option>
            <option value="evening">evening</option>
          </select>
        </label>
        <p data-kamski-error-for={fields.slot.errorFor} />
        <label>
          {t(locale, "bookingPurpose")}
          <input name={fields.purpose.name} type="text" />
        </label>
        <p data-kamski-error-for={fields.purpose.errorFor} />
        <button type="submit">{t(locale, "book")}</button>
      </form>
      {message === "" ? null : <p role="status">{message}</p>}
      {expired ? (
        <p>
          <a
            href={signInPath(
              localizedPath("/login", locale),
              localizedPath(props.pathname, locale),
            )}
          >
            {t(locale, "signInAgain")}
          </a>
        </p>
      ) : null}
    </main>
  );
}
