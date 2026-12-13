import type { LayoutProps } from "@kamski-js/frontend";

export default function Layout(props: LayoutProps) {
  return (
    <>
      <nav>
        <a href="/">Home</a> <a href="/app/items">Items</a> <a href="/status">Status</a>
      </nav>
      {props.children}
    </>
  );
}
