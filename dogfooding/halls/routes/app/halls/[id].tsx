import { definePage, notFound, type ClientLoadContext, type PageProps } from "@kamski-js/frontend";
import { navigate } from "@kamski-js/frontend/client";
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
  loading: PageLoading,
  render: "client",
  title: (props) => props.hall.name,
});

export default function HallDetail(props: PageProps<typeof page>) {
  const locale = props.locale;
  const [date, setDate] = useState("2027-01-09");
  const [slot, setSlot] = useState<"morning" | "afternoon" | "evening">("morning");
  const [purpose, setPurpose] = useState("");
  const [message, setMessage] = useState("");
  const submit = async (event: Event): Promise<void> => {
    event.preventDefault();
    const client = apiClient();
    try {
      const booking = await client.request("POST /api/bookings", {
        body: { date, hallId: props.hall.id, purpose, slot },
      });
      navigate(localizedPath(`/app/bookings/${booking.id}`, locale));
    } catch (error) {
      if (client.isDeclaredError("POST /api/bookings", error) && error.status === 409) {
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
    </main>
  );
}
