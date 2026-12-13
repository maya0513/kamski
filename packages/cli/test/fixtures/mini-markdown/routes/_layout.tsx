import type { LayoutProps } from "@kamski-js/frontend";

export default function RootLayout(props: LayoutProps) {
  return (
    <div>
      <header>{props.slots.header}</header>
      <main>{props.children}</main>
      {typeof props.data?.author === "string" ? <footer>by {props.data.author}</footer> : null}
    </div>
  );
}
