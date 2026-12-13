import Counter from "../islands/Counter.tsx";
import Plain from "../islands/Plain.ts";

export default function Home() {
  return (
    <main>
      <Counter initial={1} />
      <Plain label="plain island" />
    </main>
  );
}
