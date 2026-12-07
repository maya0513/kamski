/**
 * スキーマの内省情報（OpenAPI 生成のための形の写し）。
 *
 * 各コンストラクタが自分の形をこの形で持つ。持てないスキーマ
 * （合成の途中で子に内省情報がない場合など）は description 自体を
 * 持たず、変換側は黙って落とさずエラーにする。土台（validator.ts）
 * と合成部品（validator-composite.ts）の両方が使うため、循環を
 * 避けて葉のモジュールに置く。
 */
export type SchemaDescription =
  | { kind: "string"; minLength?: number; maxLength?: number; pattern?: string }
  | { kind: "number"; int?: boolean; min?: number; max?: number }
  | { kind: "boolean" }
  | { kind: "null" }
  | { kind: "literal"; value: string | number | boolean }
  | { kind: "file"; maxSize?: number; types?: readonly string[] }
  | { kind: "coerce-number"; int?: boolean; min?: number; max?: number }
  | { kind: "optional"; inner: SchemaDescription }
  | { kind: "array"; item: SchemaDescription }
  | { kind: "object"; shape: Record<string, SchemaDescription> }
  | { kind: "union"; options: readonly SchemaDescription[] };
