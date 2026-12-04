import type { LayoutProps } from "@kamski-js/frontend";

export default function BlogLayout(props: LayoutProps) {
  return (
    <section data-layout="blog" data-blog-param={props.params.slug ?? "index"}>
      {props.children}
    </section>
  );
}
