import type { LayoutProps } from "@kamski-js/frontend";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <link rel="alternate" type="application/rss+xml" title="Field Notes" href="/articles.xml" />
      <header>
        <p>
          <strong>Field Notes</strong>
        </p>
        <nav>
          <a href="/">Home</a> <a href="/articles">Articles</a> <a href="/tags">Tags</a>{" "}
          <a href="/authors">Authors</a> <a href="/search">Search</a> <a href="/about">About</a>{" "}
          <a href="/articles.xml">RSS</a>
        </nav>
      </header>
      {props.slots.aside === undefined ? null : <aside>{props.slots.aside}</aside>}
      {props.children}
      <footer>
        <p>Field Notes — a fictional journal of slow landscape observation. Built with kamski.</p>
      </footer>
    </>
  );
}
