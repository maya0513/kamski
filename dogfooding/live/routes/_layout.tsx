import type { LayoutProps } from "@kamski-js/frontend";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <header>
        <p>
          <strong>Live Board</strong>
        </p>
        <nav>
          <a href="/">Board</a> <a href="/channels">Channels</a>
        </nav>
      </header>
      {props.children}
      <footer>
        <p>Live Board — a fictional work-site board. Built with kamski.</p>
      </footer>
    </>
  );
}
