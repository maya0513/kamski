import {
  identifierName,
  literalString,
  memberParts,
  nodeOf,
  propertyName,
  unwrapChain,
  type AstNode,
} from "./ast-node.ts";

export interface ClientEnvCheckState {
  accessorNames: ReadonlySet<string>;
  clientEnvKeys: ReadonlySet<string> | null;
  envKeys: ReadonlySet<string>;
  hookNames: ReadonlySet<string>;
  id: string;
  namespaceNames: ReadonlySet<string>;
}

export function collectEnvImports(program: AstNode): {
  accessorNames: Set<string>;
  hookNames: Set<string>;
  namespaceNames: Set<string>;
} {
  const accessorNames = new Set<string>();
  const hookNames = new Set<string>();
  const namespaceNames = new Set<string>();
  for (const entry of program.body as unknown[]) {
    const node = nodeOf(entry);
    if (
      node?.type !== "ImportDeclaration" ||
      literalString(nodeOf(node.source)) !== "#kamski/env"
    ) {
      continue;
    }
    for (const specifierEntry of node.specifiers as unknown[]) {
      const specifier = nodeOf(specifierEntry) as AstNode;
      const local = identifierName(nodeOf(specifier.local)) as string;
      if (specifier.type === "ImportNamespaceSpecifier") {
        namespaceNames.add(local);
      } else if (specifier.type === "ImportSpecifier") {
        const imported =
          identifierName(nodeOf(specifier.imported)) ?? literalString(nodeOf(specifier.imported));
        if (imported === "clientEnv") {
          accessorNames.add(local);
        } else if (imported === "useClientEnv") {
          hookNames.add(local);
        }
      }
    }
  }
  return { accessorNames, hookNames, namespaceNames };
}

function failClientEnv(state: ClientEnvCheckState, key: string | null): never {
  if (key === null) {
    throw new Error(
      `browser modules must read client env through literal keys of "#kamski/env" (${state.id}): computed access cannot be checked against the declared public env vars`,
    );
  }
  if (state.envKeys.has(key)) {
    throw new Error(
      `browser modules must not read the non-public env var "${key}" through "#kamski/env" (${state.id}): declare expose: "client" for ${key} in defineServer env to publish it`,
    );
  }
  throw new Error(
    `browser modules must not read the undeclared env var "${key}" through "#kamski/env" (${state.id}): declare it with expose: "client" in defineServer env`,
  );
}

export function checkClientEnvKey(state: ClientEnvCheckState, key: string | null): void {
  if (state.clientEnvKeys === null) {
    return;
  }
  if (key === null || !state.clientEnvKeys.has(key)) {
    failClientEnv(state, key);
  }
}

export function isClientEnvObject(state: ClientEnvCheckState, node: AstNode | null): boolean {
  const unwrapped = unwrapChain(node);
  if (unwrapped === null) {
    return false;
  }
  const name = identifierName(unwrapped);
  if (name !== null && state.accessorNames.has(name)) {
    return true;
  }
  if (unwrapped.type === "CallExpression") {
    const callee = identifierName(unwrapChain(nodeOf(unwrapped.callee)));
    return callee !== null && state.hookNames.has(callee);
  }
  if (unwrapped.type === "MemberExpression") {
    const { object } = memberParts(unwrapped);
    const objectName = identifierName(object);
    return (
      objectName !== null &&
      state.namespaceNames.has(objectName) &&
      propertyName(unwrapped) === "clientEnv"
    );
  }
  return false;
}
