import {
  Image,
  definePage,
  notFound,
  withReturnPath,
  type ClientLoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import { ApiError, navigate } from "@kamski-js/frontend/client";
import type { RouteParams } from "@kamski-js/frontend/routes";
import { useState } from "preact/hooks";
import { localizedPath, t, type Locale } from "../../../.kamski/i18n.ts";
import { apiClient } from "../../../lib/api.ts";

export const page = definePage({
  load: async ({ locale, params }: ClientLoadContext<Locale, RouteParams<"/app/halls/[id]">>) => {
    const id = params.id;
    const client = apiClient();
    try {
      const hall = await client.request("GET /api/halls/[id]", {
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
  const locale = props.locale;
  const [date, setDate] = useState("2027-01-09");
  const [slot, setSlot] = useState<"morning" | "afternoon" | "evening">("morning");
  const [purpose, setPurpose] = useState("");
  const [message, setMessage] = useState("");
  const [expired, setExpired] = useState(false);
  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    const client = apiClient();
    try {
      const booking = await client.request("POST /api/bookings", {
        body: { date, hallId: props.hall.id, purpose, slot },
      });
      navigate(localizedPath(`/app/bookings/${booking.id}`, locale));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setExpired(true);
        setMessage(t(locale, "sessionExpired"));
      } else if (client.isDeclaredError("POST /api/bookings", error) && error.status === 409) {
        setMessage(t(locale, "slotTaken"));
      } else if (client.isDeclaredError("POST /api/bookings", error)) {
        setMessage(t(locale, "notFoundBody"));
      } else {
        setMessage(t(locale, "loadFailed"));
      }
    }
  };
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
      <form onSubmit={submit}>
        <label>
          {t(locale, "bookingDate")}
          <input
            onInput={(event) => setDate((event.target as HTMLInputElement).value)}
            type="date"
            value={date}
          />
        </label>
        <label>
          {t(locale, "bookingSlot")}
          <select
            onChange={(event) => setSlot((event.target as HTMLSelectElement).value as typeof slot)}
            value={slot}
          >
            <option value="morning">morning</option>
            <option value="afternoon">afternoon</option>
            <option value="evening">evening</option>
          </select>
        </label>
        <label>
          {t(locale, "bookingPurpose")}
          <input
            onInput={(event) => setPurpose((event.target as HTMLInputElement).value)}
            type="text"
            value={purpose}
          />
        </label>
        <button type="submit">{t(locale, "book")}</button>
      </form>
      {message === "" ? null : <p role="status">{message}</p>}
      {expired ? (
        <p>
          <a
            href={withReturnPath(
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
