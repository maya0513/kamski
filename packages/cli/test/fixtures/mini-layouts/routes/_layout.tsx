import type { LayoutProps } from "@kamski-js/frontend";
import Chip from "../islands/Chip.tsx";

export default function RootLayout(props: LayoutProps) {
  return (
    <div data-layout="root" data-root-param={props.params.slug ?? "none"}>
      <Chip label="root" />
      {props.children}
    </div>
  );
}
