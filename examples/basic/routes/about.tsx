import VisibleNote from "../islands/VisibleNote.tsx";

export default function About() {
  return (
    <main>
      <h1>about</h1>
      <p>
        This page has one island, declared with the "visible" hydration trigger: its
        JavaScript is not loaded until the island is about to enter the viewport.
      </p>
      <VisibleNote />
    </main>
  );
}
