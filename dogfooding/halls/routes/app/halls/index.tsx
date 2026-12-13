import { definePage, type ClientLoadContext, type PageProps } from "@kamski-js/frontend";
import { localizedPath, t, type Locale } from "../../../.kamski/i18n.ts";
import { PageError, PageLoading } from "../../../components/PageStates.tsx";
import { apiClient } from "../../../lib/api.ts";

export const page = definePage({
  error: PageError,
  load: async ({ locale }: ClientLoadContext<Locale>) => {
    const output = await apiClient().request("GET /api/halls");
    return { halls: output.halls, locale };
  },
  loading: PageLoading,
  render: "client",
  title: (props) => t(props.locale, "appHalls"),
});

export default function Halls(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{t(props.locale, "appHalls")}</h1>
      <ul>
        {props.halls.map((hall) => (
          <li key={hall.id}>
            <a href={localizedPath(`/app/halls/${hall.id}`, props.locale)}>{hall.name}</a> —{" "}
            {t(props.locale, "capacity")} {hall.capacity}; {t(props.locale, "equipment")}:{" "}
            {hall.equipment.join(", ")}
          </li>
        ))}
      </ul>
    </main>
  );
}
