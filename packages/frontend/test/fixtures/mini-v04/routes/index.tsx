import { Slot } from "@kamski-js/frontend";

export default function Home() {
  return (
    <>
      <Slot name="header">
        <span>v04 header slot</span>
      </Slot>
      <h1>v04 home</h1>
    </>
  );
}
