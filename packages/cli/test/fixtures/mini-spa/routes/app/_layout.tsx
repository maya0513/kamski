import type { LayoutProps } from "@kamski-js/frontend";

export default function AppLayout(props: LayoutProps) {
  return (
    <section>
      <p>app shell</p>
      {props.children}
    </section>
  );
}
