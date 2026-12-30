import {
  definePage,
  notFound,
  redirect,
  signInPath,
  type ClientLoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import { isUnauthorized } from "@kamski-js/frontend/client";
import type { RouteParams } from "@kamski-js/frontend/routes";
import { useRef, useState } from "preact/hooks";
import { localizedPath, t, type Locale } from "#kamski/i18n";
import { apiClient } from "../../../lib/api.ts";
import { v } from "@kamski-js/validation";

export const page = definePage({
  params: v.object({ id: v.string() }),
  load: async ({
    locale,
    params,
    pathname,
  }: ClientLoadContext<Locale, RouteParams<"/app/bookings/[id]">>) => {
    const id = params.id;
    const client = apiClient();
    try {
      const { body: booking } = await client.request("GET /api/bookings/[id]", {
        params: { id },
      });
      return { booking, locale };
    } catch (error) {
      if (client.isDeclaredError("GET /api/bookings/[id]", error)) {
        return notFound();
      }
      if (isUnauthorized(error)) {
        return redirect(
          signInPath(localizedPath("/login", locale), localizedPath(pathname, locale)),
        );
      }
      throw error;
    }
  },
  prefetch: "none",
  render: "client",
  title: (props) => props.booking.purpose,
});

export default function BookingDetail(props: PageProps<typeof page>) {
  const locale = props.locale;
  const [status, setStatus] = useState(props.booking.status);
  const [message, setMessage] = useState("");
  const [expired, setExpired] = useState(false);
  const [cancelling, setCancelling] = useState(false),
    cancellingRef = useRef(false);
  const cancel = async (): Promise<void> => {
    if (cancellingRef.current) {
      return;
    }
    cancellingRef.current = true;
    setCancelling(true);
    try {
      const { body: booking } = await apiClient().request("POST /api/bookings/[id]/cancel", {
        params: { id: props.booking.id },
      });
      setStatus(booking.status);
      setMessage(t(locale, "bookingCancelled"));
    } catch (error) {
      if (isUnauthorized(error)) {
        setExpired(true);
        setMessage(t(locale, "sessionExpired"));
      } else {
        setMessage(t(locale, "loadFailed"));
      }
    } finally {
      cancellingRef.current = false;
      setCancelling(false);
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
        <button disabled={cancelling} onClick={() => void cancel()} type="button">
          {t(locale, "cancelBooking")}
        </button>
      ) : null}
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
