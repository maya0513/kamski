import {
  Image,
  notFound,
  type LoadContext,
  type LoadProps,
  type StaticPathsContext,
} from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";

export const mode = "ssg";

export function getStaticPaths({ ctx }: StaticPathsContext<AppCtx>) {
  return ctx.specimens.map((specimen) => ({ params: { slug: specimen.slug } }));
}

export function load({ ctx, params }: LoadContext<AppCtx>) {
  const specimen = ctx.specimens.find((entry) => entry.slug === params.slug);
  if (specimen === undefined) {
    return notFound();
  }
  return { specimen };
}

export default function SpecimenPage(props: LoadProps<typeof load>) {
  const { specimen } = props;
  return (
    <main>
      <h1>{specimen.name}</h1>
      <p>
        <em>{specimen.latin}</em>
      </p>
      <Image alt={`Reconstruction of ${specimen.name}`} src={specimen.image} />
      <dl>
        <dt>Era</dt>
        <dd>{specimen.era}</dd>
        <dt>Diet</dt>
        <dd>{specimen.diet}</dd>
        <dt>Length</dt>
        <dd>{specimen.lengthM} m</dd>
        <dt>Weight</dt>
        <dd>{specimen.weightKg} kg</dd>
        <dt>Found</dt>
        <dd>
          {specimen.foundYear}, {specimen.region}
        </dd>
      </dl>
      <p>{specimen.blurb}</p>
      <p>
        <a href="/specimens">Back to the catalog</a>
      </p>
    </main>
  );
}
