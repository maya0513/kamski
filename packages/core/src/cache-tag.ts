import { isRecord } from "./record.ts";

const TAG_BRAND = Symbol.for("kamski.cacheTag");
const TARGET_BRAND = Symbol.for("kamski.cacheTagTarget");
const PLACEHOLDER = /\{(?<name>[A-Za-z_][A-Za-z0-9_]*)\}/gu;
const MAX_TAG_LENGTH = 128;
const MAX_TAGS = 32;

export type CacheTagPlaceholderNames<Template extends string> =
  Template extends `${string}{${infer Name}}${infer Rest}`
    ? Name | CacheTagPlaceholderNames<Rest>
    : never;

export type CacheTagValue = number | string | readonly (number | string)[];

export type CacheTagValues<Template extends string> = Record<
  CacheTagPlaceholderNames<Template>,
  CacheTagValue
>;

export interface CacheTag<Template extends string = string> {
  readonly template: Template;
  for(values: CacheTagValues<Template>): CacheTagTarget<Template>;
}

export interface CacheTagTarget<Template extends string = string> {
  readonly tag: string;
  readonly template: Template;
}

export type CacheInvalidationTarget = CacheTag | CacheTagTarget;

function placeholderNames(template: string): string[] {
  const names: string[] = [];
  let rest = template;
  for (;;) {
    const open = rest.indexOf("{");
    if (open === -1) {
      return names;
    }
    const close = rest.indexOf("}", open);
    const name = rest.slice(open + 1, close);
    if (!names.includes(name)) {
      names.push(name);
    }
    rest = rest.slice(close + 1);
  }
}

function assertTemplate(template: unknown): asserts template is string {
  if (typeof template !== "string") {
    throw new TypeError("cache tag template must be a non-empty string of at most 128 characters");
  }
  if (template === "" || template.length > MAX_TAG_LENGTH) {
    throw new Error("cache tag template must be a non-empty string of at most 128 characters");
  }
  const rest = template.replaceAll(PLACEHOLDER, "");
  if (rest.includes("{") || rest.includes("}")) {
    throw new Error(`cache tag template must write placeholders as {name}: ${template}`);
  }
}

function valueText(template: string, name: string, value: unknown): string {
  if (Array.isArray(value)) {
    return value.map((entry) => valueText(template, name, entry)).join("/");
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value !== "string" || value === "" || /[{}]/u.test(value)) {
    throw new Error(
      `cache tag ${template} placeholder {${name}} must be filled with a non-empty string, a finite number, or an array of those without braces`,
    );
  }
  return value;
}

function expandTemplate(template: string, values: unknown): string {
  const names = placeholderNames(template);
  if (!isRecord(values)) {
    throw new TypeError(
      `cache tag ${template} values must be an object naming ${names.length === 0 ? "no placeholders" : names.map((name) => `{${name}}`).join(", ")}`,
    );
  }
  for (const key of Object.keys(values)) {
    if (!names.includes(key)) {
      throw new Error(
        `cache tag ${template} has no placeholder {${key}}: placeholders are ${names.length === 0 ? "none" : names.map((name) => `{${name}}`).join(", ")}`,
      );
    }
  }
  const tag = template.replaceAll(PLACEHOLDER, (_match, name: string) => {
    if (!Object.hasOwn(values, name)) {
      throw new Error(`cache tag ${template} placeholder {${name}} must be filled`);
    }
    return valueText(template, name, values[name]);
  });
  if (tag.length > MAX_TAG_LENGTH) {
    throw new Error(`cache tag ${template} must expand to at most 128 characters`);
  }
  return tag;
}

export function defineCacheTag<const Template extends string>(
  template: Template,
): CacheTag<Template> {
  assertTemplate(template);
  const declaration: CacheTag<Template> = {
    for: (values: CacheTagValues<Template>): CacheTagTarget<Template> => {
      const target: CacheTagTarget<Template> = {
        tag: expandTemplate(template, values),
        template,
      };
      Object.defineProperty(target, TARGET_BRAND, { value: true });
      return Object.freeze(target);
    },
    template,
  };
  Object.defineProperty(declaration, TAG_BRAND, { value: true });
  return Object.freeze(declaration);
}

export function isCacheTag(value: unknown): value is CacheTag {
  return typeof value === "object" && value !== null && Reflect.get(value, TAG_BRAND) === true;
}

export function isCacheTagTarget(value: unknown): value is CacheTagTarget {
  return typeof value === "object" && value !== null && Reflect.get(value, TARGET_BRAND) === true;
}

export function cacheTagTemplateOf(target: CacheInvalidationTarget): string {
  return target.template;
}

function concreteTag(subject: string, target: unknown): string {
  if (isCacheTagTarget(target)) {
    assertTemplate(target.template);
    const { tag } = target;
    if (typeof tag !== "string" || tag === "" || tag.length > MAX_TAG_LENGTH || /[{}]/u.test(tag)) {
      throw new Error(`${subject} must list cache tags derived with defineCacheTag()`);
    }
    return tag;
  }
  if (isCacheTag(target)) {
    assertTemplate(target.template);
    if (placeholderNames(target.template).length > 0) {
      throw new Error(
        `${subject} lists the cache tag ${target.template} without values: fill its placeholders with .for({ ... })`,
      );
    }
    return target.template;
  }
  throw new TypeError(
    `${subject} must list cache tags declared with defineCacheTag(), not string tags`,
  );
}

export function resolveCacheTagTargets(subject: string, targets: readonly unknown[]): string[] {
  if (targets.length > MAX_TAGS) {
    throw new Error(`${subject} must list at most 32 cache tags: ${targets.length}`);
  }
  const tags: string[] = [];
  for (const target of targets) {
    const tag = concreteTag(subject, target);
    if (!tags.includes(tag)) {
      tags.push(tag);
    }
  }
  return tags;
}
