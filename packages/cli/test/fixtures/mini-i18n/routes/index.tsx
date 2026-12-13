import { definePage, type PageProps, type LoadContext } from "@kamski-js/frontend";
import { getCollection } from "../.kamski/content.ts";
import { formatters, localizedPath, t, type Locale } from "../.kamski/i18n.ts";

export const page = definePage({
render: "static",
load({ locale }: LoadContext<unknown, Locale>) {
  return { locale, posts: getCollection("posts", locale) };
},
});

export default function Home(props: PageProps<typeof page>) {
  const locale = props.locale;
  return (
    <main>
      <h1>{t(locale, "greeting", { name: "Maya" })}</h1>
      <p>{t(locale, "notes", { count: props.posts.length })}</p>
      <p>{formatters(locale).number(1234.5)}</p>
      <ul>
        {props.posts.map((post) => (
          <li key={post.id}>
            <a href={localizedPath(`/posts/${post.id}`, locale)}>{post.data.title}</a>
          </li>
        ))}
      </ul>
    </main>
  );
}
