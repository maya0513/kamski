import { Image, type LoadContext, type LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

export const mode = "ssg";

export function load({ ctx }: LoadContext<AppCtx>) {
  return {
    articles: ctx.articles,
    featuredProducts: ctx.products.filter((product) => product.stock > 0).slice(0, 3),
    featuredSpecimens: ctx.specimens.slice(0, 3),
  };
}

export default function Home(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Saurus Institute</h1>
      <p>
        A fictional dinosaur research institute and park. We dig, we study, we gift-shop. Everything
        on this site is invented, including the dinosaurs' opinions.
      </p>
      <Image
        alt="The main excavation hall at the Saurus Institute"
        loading="eager"
        src="hero.png"
      />
      <section>
        <h2>Featured specimens</h2>
        <ul>
          {props.featuredSpecimens.map((specimen) => (
            <li key={specimen.slug}>
              <a href={`/specimens/${specimen.slug}`}>{specimen.name}</a> — {specimen.era},{" "}
              {specimen.lengthM} m
            </li>
          ))}
        </ul>
        <p>
          <a href="/specimens">Browse the full catalog</a>
        </p>
      </section>
      <section>
        <h2>From the field notes</h2>
        <ul>
          {props.articles.map((article) => (
            <li key={article.slug}>
              <a href={`/notes/${article.slug}`}>{article.title}</a> ({article.date})
            </li>
          ))}
        </ul>
      </section>
      <section>
        <h2>In the shop</h2>
        <ul>
          {props.featuredProducts.map((product) => (
            <li key={product.slug}>
              <a href={`/shop/${product.slug}`}>{product.name}</a> — ¥{product.price}
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
