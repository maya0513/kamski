import type { LayoutProps } from "@kamski-js/frontend";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <header>
        <p>
          <strong>Admin Console</strong>
        </p>
        <nav>
          <a href="/">Home</a> <a href="/records">Records</a> <a href="/api-docs">API</a>{" "}
          <a href="/status">Status</a> <a href="/account">Account</a> <a href="/login">Sign in</a>{" "}
          <a href="/admin">Admin</a>
        </nav>
      </header>
      {props.children}
      <footer>
        <p>Admin Console — a fictional operations console. Built with kamski.</p>
      </footer>
    </>
  );
}
