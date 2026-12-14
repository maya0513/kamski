import type { CategoryNode } from "../data.ts";

export function CategoryTree(props: { tree: CategoryNode[] }) {
  return (
    <ul>
      {props.tree.map((node) => (
        <li key={node.entry.id}>
          <a href={`/categories/${node.entry.id}`}>{node.entry.data.name}</a>
          {` (${node.count})`}
          <ul>
            {node.children.map((child) => (
              <li key={child.id}>
                <a href={`/categories/${child.id}`}>{child.data.name}</a>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}
