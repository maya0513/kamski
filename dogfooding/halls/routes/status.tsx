import { definePage, type LoadContext, type PageProps } from "@kamski-js/frontend";
import { t, type Locale } from "#kamski/i18n";
import { bookingsTag } from "../server/cache-tags.ts";
import { confirmedCount } from "../server/data.ts";
import type { AppCtx } from "../kamski.server.ts";

export const page = definePage({
  cache: { tags: [bookingsTag], ttlSeconds: 60 },
  load: ({ ctx, locale }: LoadContext<AppCtx, Locale>) => ({
    confirmed: confirmedCount(ctx.bookings),
    hallCount: ctx.halls.length,
    locale,
  }),
  navigation: "document",
  render: "server",
  sitemap: true,
  title: (props) => t(props.locale, "status"),
});

export default function Status(props: PageProps<typeof page>) {
  return (
    <main>
      <h1>{t(props.locale, "status")}</h1>
      <p>{t(props.locale, "statusIntro")}</p>
      <p>
        {t(props.locale, "appHalls")}: {props.hallCount}
      </p>
      <p>
        {t(props.locale, "confirmedBookings")}: {props.confirmed}
      </p>
    </main>
  );
}
