declare const fileValueBrand: unique symbol;

export type FileValueBrand = typeof fileValueBrand;

export interface FileValue {
  readonly [fileValueBrand]?: true;
  readonly name: string;
  readonly size: number;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

export type SchemaDescription =
  | {
      readonly kind: "string";
      readonly minLength?: number;
      readonly maxLength?: number;
      readonly pattern?: string;
      readonly format?: "email" | "date";
    }
  | {
      readonly kind: "number" | "coerce-number";
      readonly int?: true;
      readonly min?: number;
      readonly max?: number;
    }
  | { readonly kind: "boolean" }
  | { readonly kind: "coerce-boolean" }
  | { readonly kind: "null" }
  | { readonly kind: "literal"; readonly value: string | number | boolean }
  | {
      readonly kind: "array";
      readonly item: SchemaDescription;
      readonly minLength?: number;
      readonly maxLength?: number;
    }
  | {
      readonly kind: "object";
      readonly shape: Readonly<Record<string, SchemaDescription>>;
      readonly strict?: true;
    }
  | { readonly kind: "optional"; readonly inner: SchemaDescription }
  | { readonly kind: "union"; readonly options: readonly SchemaDescription[] }
  | {
      readonly kind: "file";
      readonly maxSize?: number;
      readonly types?: readonly string[];
    }
  | { readonly kind: "reference"; readonly collection: string };
