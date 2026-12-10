import type { LayoutProps } from "@kamski-js/frontend";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <header>
        <p>
          <strong>Photo Desk</strong>
        </p>
        <nav>
          <a href="/">Latest photos</a> <a href="/submit">Submit a photo</a>{" "}
          <a href="/login">Sign in</a>
        </nav>
      </header>
      {props.children}
      <footer>
        <p>Photo Desk — a fictional photo submission desk. Built with kamski.</p>
      </footer>
    </>
  );
}
