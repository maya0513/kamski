export const title = "Something went wrong — Field Notes";

export default function ErrorPage() {
  return (
    <main>
      <h1>500 — the notebook got wet</h1>
      <p>
        Something broke while preparing this page. The notes themselves are safe; please try again
        in a moment.
      </p>
      <p>
        <a href="/">Return home</a>
      </p>
    </main>
  );
}
