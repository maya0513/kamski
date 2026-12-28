export type MessageValue = string | number | boolean | Date | readonly string[];

export type MessageValues = Readonly<Record<string, MessageValue>>;

export type IcuNumberStyle =
  | { readonly kind: "decimal" }
  | { readonly kind: "integer" }
  | { readonly kind: "percent" }
  | { readonly kind: "currency"; readonly currency: string };

export interface IcuChoice {
  readonly selector: string;
  readonly message: readonly IcuNode[];
}

export interface IcuChoices {
  readonly other: IcuChoice;
  readonly all: readonly IcuChoice[];
}

export type IcuNode =
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "pound" }
  | { readonly kind: "argument"; readonly name: string }
  | { readonly kind: "number"; readonly name: string; readonly style: IcuNumberStyle }
  | {
      readonly kind: "date";
      readonly name: string;
      readonly style: "short" | "medium" | "long" | "full";
    }
  | {
      readonly kind: "time";
      readonly name: string;
      readonly style: "short" | "medium" | "long" | "full";
    }
  | {
      readonly kind: "plural" | "selectordinal";
      readonly name: string;
      readonly offset: number;
      readonly options: IcuChoices;
    }
  | { readonly kind: "select"; readonly name: string; readonly options: IcuChoices };

export { formatIcuMessage, icuPlaceholderNames, renderMessageValue } from "./icu-format.ts";
export { parseIcuMessage } from "./icu-parse.ts";
