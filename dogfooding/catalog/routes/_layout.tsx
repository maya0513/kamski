import type { LayoutProps } from "@kamski-js/frontend";

export default function SiteLayout(props: LayoutProps) {
  return (
    <>
      <link rel="stylesheet" href="/style.css" />
      <header>
        <p>
          <strong>Product Catalog</strong>
        </p>
        <nav>
          <a href="/">Home</a> <a href="/products">Products</a> <a href="/browse">Browse</a>
        </nav>
      </header>
      {props.children}
      <footer>
        <p>Product Catalog — a fictional homeware catalog. Built with kamski.</p>
      </footer>
    </>
  );
}
