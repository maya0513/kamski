import type { LayoutProps } from "@kamski-js/frontend";

export default function Layout(props: LayoutProps) {
  return (
    <div>
      <header>stream layout</header>
      <main>{props.children}</main>
      <aside>{props.slots.side}</aside>
    </div>
  );
}
