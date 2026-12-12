import type { LayoutProps } from "@kamski-js/frontend";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <header>
        <p>
          <strong>Maple Street Library</strong>
        </p>
        <nav>
          <a href="/">Home</a> <a href="/books">Books</a> <a href="/authors">Authors</a>{" "}
          <a href="/api-docs">API</a> <a href="/account">My loans</a> <a href="/desk">Desk</a>{" "}
          <a href="/login">Sign in</a>
        </nav>
      </header>
      {props.children}
      <footer>
        <p>Maple Street Library — a fictional branch library. Built with kamski.</p>
      </footer>
    </>
  );
}
