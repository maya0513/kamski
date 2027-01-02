import {
  definePage,
  notFound,
  type LoadContext,
  type PageProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import type { RouteParams } from "@kamski-js/frontend/routes";
import { getCollection, getEntry } from "#kamski/content";
import type { Locale } from "#kamski/i18n";
import { v } from "@kamski-js/validation";

export const page = definePage({
  params: v.object({ slug: v.string() }),
  getStaticPaths: ({ locale }: StaticPathsContext<unknown, Locale>) =>
    getCollection("guides", locale).map((entry) => ({ params: { slug: entry.id } })),
  load: ({ locale, params }: LoadContext<unknown, Locale, RouteParams<"/guide/[slug]">>) => {
    const entry = getEntry("guides", params.slug, locale);
    if (entry === undefined) {
      return notFound();
    }
    return { body: entry.html, locale, title: entry.data.title };
  },
  render: "static",
  navigation: "swap",
  prefetch: { freshFor: "60s", on: "intent" },
  title: (props) => props.title,
});

export default function GuidePage(props: PageProps<typeof page>) {
  return (
    <main>
      <div dangerouslySetInnerHTML={{ __html: props.body }} />
    </main>
  );
}
