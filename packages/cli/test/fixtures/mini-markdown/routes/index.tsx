import { Slot } from "@kamski-js/frontend";

export default function Home() {
  return (
    <>
      <Slot name="header">
        <span>markdown header slot</span>
      </Slot>
      <h1>markdown home</h1>
    </>
  );
}
