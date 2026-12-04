import type { LayoutProps } from "@kamski-js/frontend";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <header>
        <nav>
          <a href="/">home</a> <a href="/about">about</a> <a href="/blog/hello">blog</a>{" "}
          <a href="/guide">guide</a>
        </nav>
        {props.slots.header}
      </header>
      {props.children}
      <footer>
        built with kamski
        {typeof props.data?.author === "string" ? <> · written by {props.data.author}</> : null}
      </footer>
    </>
  );
}
