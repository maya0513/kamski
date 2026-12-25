export type SchemaDescription =
  | {
      kind: "string";
      minLength?: number;
      maxLength?: number;
      pattern?: string;
      format?: "date" | "email";
    }
  | { kind: "number"; int?: boolean; min?: number; max?: number }
  | { kind: "boolean" }
  | { kind: "null" }
  | { kind: "literal"; value: string | number | boolean }
  | { kind: "file"; maxSize?: number; types?: readonly string[] }
  | { kind: "reference"; collection: string }
  | { kind: "coerce-boolean" }
  | { kind: "coerce-number"; int?: boolean; min?: number; max?: number }
  | { kind: "optional"; inner: SchemaDescription }
  | { kind: "array"; item: SchemaDescription; minLength?: number; maxLength?: number }
  | { kind: "object"; shape: Record<string, SchemaDescription> }
  | { kind: "union"; options: readonly SchemaDescription[] };
