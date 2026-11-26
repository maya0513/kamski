import type { LayoutProps } from "kamski";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <header>
        <nav>
          <a href="/">home</a> <a href="/about">about</a> <a href="/blog/hello">blog</a>
        </nav>
      </header>
      {props.children}
      <footer>built with kamski</footer>
    </>
  );
}
