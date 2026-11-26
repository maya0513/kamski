import Frame from "../islands/Frame.tsx";
import Inner from "../islands/Inner.tsx";

export const meta = { description: "v03 home", image: "/og.png" };

export default function Home() {
  return (
    <main>
      <h1>v03 home</h1>
      <Frame label="outer">
        <p>static child</p>
        <Inner note="nested" />
      </Frame>
    </main>
  );
}
