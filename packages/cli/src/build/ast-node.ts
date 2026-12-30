export interface AstNode {
  [key: string]: unknown;
  type: string;
}

export function isNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

export function childNodes(node: AstNode): AstNode[] {
  const children: AstNode[] = [];
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (isNode(entry)) {
          children.push(entry);
        }
      }
    } else if (isNode(value)) {
      children.push(value);
    }
  }
  return children;
}

export function nodeOf(value: unknown): AstNode | null {
  return isNode(value) ? value : null;
}

export function identifierName(node: AstNode | null): string | null {
  return node?.type === "Identifier" ? (node.name as string) : null;
}

export function literalString(node: AstNode | null): string | null {
  if (node === null) {
    return null;
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "TemplateLiteral" && (node.expressions as unknown[]).length === 0) {
    const quasi = (node.quasis as AstNode[])[0] as AstNode;
    return (quasi.value as { cooked: string }).cooked;
  }
  return null;
}

export function unwrapChain(node: AstNode | null): AstNode | null {
  let current = node;
  while (current?.type === "ChainExpression") {
    current = nodeOf(current.expression);
  }
  return current;
}

export function memberParts(node: AstNode): {
  computed: boolean;
  object: AstNode | null;
  property: AstNode | null;
} {
  return {
    computed: node.computed === true,
    object: unwrapChain(nodeOf(node.object)),
    property: nodeOf(node.property),
  };
}

export function propertyName(node: AstNode): string | null {
  const { computed, property } = memberParts(node);
  if (!computed) {
    return identifierName(property) ?? "#private";
  }
  return literalString(property);
}
