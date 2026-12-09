import type { LoadContext, LoadProps } from "@kamski-js/frontend";
import type { AppCtx } from "../../kamski.server.ts";
import SpecimenFilter from "../../islands/SpecimenFilter.tsx";

export const mode = "ssg";

export function load({ ctx }: LoadContext<AppCtx>) {
  return { specimens: ctx.specimens };
}

export default function Specimens(props: LoadProps<typeof load>) {
  return (
    <main>
      <h1>Specimen catalog</h1>
      <p>
        Every skeleton and cast on display at the institute. The list below is static; the filters
        query the specimen API as you type.
      </p>
      <SpecimenFilter specimens={props.specimens} />
    </main>
  );
}
