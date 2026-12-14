import {
  definePage,
  notFound,
  redirect,
  withReturnPath,
  type ClientLoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import { ApiError } from "@kamski-js/frontend/client";
import type { RouteParams } from "@kamski-js/frontend/routes";
import { useState } from "preact/hooks";
import { localizedPath, t, type Locale } from "../../../.kamski/i18n.ts";
import { apiClient } from "../../../lib/api.ts";

export const page = definePage({
  load: async ({
    locale,
    params,
    pathname,
    searchParams,
  }: ClientLoadContext<Locale, RouteParams<"/app/bookings/[id]">>) => {
    const id = params.id;
    const client = apiClient();
    try {
      const booking = await client.request("GET /api/bookings/[id]", {
        params: { id },
      });
      return { booking, locale };
    } catch (error) {
      if (client.isDeclaredError("GET /api/bookings/[id]", error)) {
        return notFound();
      }
      if (error instanceof ApiError && error.status === 401) {
        const search = searchParams.toString();
        return redirect(
          withReturnPath(
            localizedPath("/login", locale),
            `${localizedPath(pathname, locale)}${search === "" ? "" : `?${search}`}`,
          ),
        );
      }
      throw error;
    }
  },
  render: "client",
  title: (props) => props.booking.purpose,
});

export default function BookingDetail(props: PageProps<typeof page>) {
  const locale = props.locale;
  const [status, setStatus] = useState(props.booking.status);
  const [message, setMessage] = useState("");
  const [expired, setExpired] = useState(false);
  const cancel = async (): Promise<void> => {
    try {
      const booking = await apiClient().request("POST /api/bookings/[id]/cancel", {
        params: { id: props.booking.id },
      });
      setStatus(booking.status);
      setMessage(t(locale, "bookingCancelled"));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setExpired(true);
        setMessage(t(locale, "sessionExpired"));
        return;
      }
      setMessage(t(locale, "loadFailed"));
    }
  };
  return (
    <main>
      <h1>{props.booking.purpose}</h1>
      <p>
        {props.booking.hallId} — {props.booking.date} {props.booking.slot}
      </p>
      <p>
        {t(locale, "bookingStatus")}: {status}
      </p>
      {status === "confirmed" ? (
        <button onClick={cancel} type="button">
          {t(locale, "cancelBooking")}
        </button>
      ) : null}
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
