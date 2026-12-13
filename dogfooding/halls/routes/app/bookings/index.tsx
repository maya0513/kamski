import { definePage, redirect, type ClientLoadContext, type PageProps } from "@kamski-js/frontend";
import { ApiError, navigate } from "@kamski-js/frontend/client";
import { useState } from "preact/hooks";
import { localizedPath, t, type Locale } from "../../../.kamski/i18n.ts";
import { PageError, PageLoading } from "../../../components/PageStates.tsx";
import { apiClient } from "../../../lib/api.ts";

export const page = definePage({
  error: PageError,
  load: async ({ locale }: ClientLoadContext<Locale>) => {
    try {
      const output = await apiClient().request("GET /api/bookings");
      return { bookings: output.bookings, locale };
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        return redirect(localizedPath("/login", locale));
      }
      throw error;
    }
  },
  loading: PageLoading,
  render: "client",
  title: (props) => t(props.locale, "appBookings"),
});

export default function Bookings(props: PageProps<typeof page>) {
  const locale = props.locale;
  const [message, setMessage] = useState("");
  const signOut = async (): Promise<void> => {
    try {
      await apiClient().request("POST /api/logout");
      navigate(localizedPath("/login", locale), { replace: true });
    } catch {
      setMessage(t(locale, "loadFailed"));
    }
  };
  return (
    <main>
      <h1>{t(locale, "appBookings")}</h1>
      {props.bookings.length === 0 ? (
        <p>{t(locale, "noBookings")}</p>
      ) : (
        <ul>
          {props.bookings.map((booking) => (
            <li key={booking.id}>
              <a href={localizedPath(`/app/bookings/${booking.id}`, locale)}>{booking.purpose}</a> —{" "}
              {booking.date} {booking.slot} ({booking.status})
            </li>
          ))}
        </ul>
      )}
      <button onClick={signOut} type="button">
        {t(locale, "logout")}
      </button>
      {message === "" ? null : <p role="status">{message}</p>}
    </main>
  );
}
