import {
  definePage,
  notFound,
  redirect,
  type ClientLoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import { ApiError } from "@kamski-js/frontend/client";
import { useState } from "preact/hooks";
import { localizedPath, t, type Locale } from "../../../.kamski/i18n.ts";
import { PageError, PageLoading } from "../../../components/PageStates.tsx";
import { apiClient } from "../../../lib/api.ts";

export const page = definePage({
  error: PageError,
  load: async ({ locale, params }: ClientLoadContext<Locale>) => {
    const id = params.id;
    if (id === undefined) {
      return notFound();
    }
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
        return redirect(localizedPath("/login", locale));
      }
      throw error;
    }
  },
  loading: PageLoading,
  render: "client",
  title: (props) => props.booking.purpose,
});

export default function BookingDetail(props: PageProps<typeof page>) {
  const locale = props.locale;
  const [status, setStatus] = useState(props.booking.status);
  const [message, setMessage] = useState("");
  const cancel = async (): Promise<void> => {
    try {
      const booking = await apiClient().request("POST /api/bookings/[id]/cancel", {
        params: { id: props.booking.id },
      });
      setStatus(booking.status);
      setMessage(t(locale, "bookingCancelled"));
    } catch {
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
    </main>
  );
}
