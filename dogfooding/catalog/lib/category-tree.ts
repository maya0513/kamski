import { h } from "preact";
import type { CategoryNode } from "../data.ts";

export function CategoryTree(props: { tree: CategoryNode[] }) {
  return h(
    "ul",
    null,
    props.tree.map((node) =>
      h(
        "li",
        { key: node.entry.id },
        h("a", { href: `/categories/${node.entry.id}` }, node.entry.data.name),
        ` (${node.count})`,
        h(
          "ul",
          null,
          node.children.map((child) =>
            h(
              "li",
              { key: child.id },
              h("a", { href: `/categories/${child.id}` }, child.data.name),
            ),
          ),
        ),
      ),
    ),
  );
}
