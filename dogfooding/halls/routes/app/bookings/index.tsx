import {
  definePage,
  redirect,
  signInPath,
  type ClientLoadContext,
  type PageProps,
} from "@kamski-js/frontend";
import { isUnauthorized, navigate } from "@kamski-js/frontend/client";
import { useRef, useState } from "preact/hooks";
import { localizedPath, t, type Locale } from "../../../.kamski/i18n.ts";
import { apiClient } from "../../../lib/api.ts";

export const page = definePage({
  load: async ({ locale, pathname, searchParams }: ClientLoadContext<Locale>) => {
    try {
      const output = await apiClient().request("GET /api/bookings");
      return { bookings: output.bookings, locale };
    } catch (error) {
      if (isUnauthorized(error)) {
        return redirect(
          signInPath(
            localizedPath("/login", locale),
            localizedPath(pathname, locale),
            searchParams,
          ),
        );
      }
      throw error;
    }
  },
  render: "client",
  title: (props) => t(props.locale, "appBookings"),
});

export default function Bookings(props: PageProps<typeof page>) {
  const locale = props.locale;
  const [message, setMessage] = useState("");
  const [signingOut, setSigningOut] = useState(false),
    signingOutRef = useRef(false);
  const signOut = async (): Promise<void> => {
    if (signingOutRef.current) {
      return;
    }
    signingOutRef.current = true;
    setSigningOut(true);
    try {
      await apiClient().request("POST /api/logout");
      navigate(localizedPath("/login", locale), { replace: true });
    } catch (error) {
      if (isUnauthorized(error)) {
        navigate(
          signInPath(localizedPath("/login", locale), localizedPath(props.pathname, locale)),
          { replace: true },
        );
        return;
      }
      setMessage(t(locale, "loadFailed"));
      signingOutRef.current = false;
      setSigningOut(false);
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
      <button disabled={signingOut} onClick={() => void signOut()} type="button">
        {t(locale, "logout")}
      </button>
      {message === "" ? null : <p role="status">{message}</p>}
    </main>
  );
}
