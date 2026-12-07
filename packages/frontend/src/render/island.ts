/**
 * Island の境界。
 *
 * 習った相手：Fresh（island はフレームワークがハイドレーションする
 * 普通の Preact コンポーネントで、外側はすべて静的 HTML のまま）と
 * Astro（ハイドレーションのタイミングを island ごとに選ぶ：load /
 * idle / visible / media / only）。境界が JSX ディレクティブではなく
 * defineIsland() という明示的なコードであるのは、Luna/Sol の
 * 「コンパイラによる暗黙の変換なし」の規則による。コンパイラ変換を要する
 * 指示ではなく、書いたものがそのまま動く。
 *
 * island の同一性は islands/ のファイル名である（Fresh 流）。
 * defineIsland に名前は渡さない。名前の二重管理（文字列とファイル名）
 * を避けるためで、ビルドがファイル名から名前を解決し、対応のない
 * island の描画はエラーにする。詳細は docs/design.md の再選択 #9。
 */
import {
  type ComponentChildren,
  type ComponentType,
  type FunctionComponent,
  createContext,
  h,
} from "preact";
import { useContext } from "preact/hooks";
import { serialize } from "../serializer.ts";

export type HydrateTrigger = "load" | "idle" | "visible" | "only" | { media: string };

export function triggerToString(trigger: HydrateTrigger): string {
  return typeof trigger === "string" ? trigger : `media:${trigger.media}`;
}

export function parseTrigger(text: string): HydrateTrigger {
  if (text === "load" || text === "idle" || text === "visible" || text === "only") {
    return text;
  }
  if (text.startsWith("media:")) {
    return { media: text.slice("media:".length) };
  }
  throw new Error(`unknown hydrate trigger: ${text}`);
}

export interface IslandInstance {
  id: number;
  name: string;
  /** この island のクライアントモジュールの URL（ファイルが同一性）。 */
  src: string;
  trigger: string;
  props: string;
}

/** ビルドが islands/ のファイルから作る、island の同一性情報。 */
export interface IslandInfo {
  name: string;
  src: string;
}

export interface IslandDefinition<Props> {
  component: ComponentType<Props>;
  trigger: HydrateTrigger;
}

/**
 * 名前解決と収集が definition に求める最小の形。Props の型引数を
 * 運ばないことで、任意の island の definition をそのまま渡せる。
 */
export interface IslandIdentity {
  trigger: HydrateTrigger;
}

export type IslandComponent<Props> = FunctionComponent<Props> & {
  definition: IslandDefinition<Props>;
};

/** Island の名前解決：definition（オブジェクト同一性）からファイル名由来の名前を引く。 */
export type IslandInfoResolver = (definition: IslandIdentity) => IslandInfo | undefined;

export interface IslandCollector {
  register(definition: IslandIdentity, props: unknown): { id: number; name: string; src: string };
  instances: IslandInstance[];
}

export function createIslandCollector(resolveInfo?: IslandInfoResolver): IslandCollector {
  const instances: IslandInstance[] = [];
  return {
    instances,
    register(definition, props) {
      const info = resolveInfo?.(definition);
      if (info === undefined) {
        throw new Error(
          "island is not registered: its module is not an islands/ file known to this build",
        );
      }
      const id = instances.length;
      instances.push({
        id,
        name: info.name,
        src: info.src,
        props: serialize(props),
        trigger: triggerToString(definition.trigger),
      });
      return { id, name: info.name, src: info.src };
    },
  };
}

export const IslandContext = createContext<IslandCollector | null>(null);

const ISLAND_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/u;

/**
 * Islands/ のファイルパスから island 名（＝ファイル名から拡張子を
 * 除いたもの）を導く。ビルドが名前解決の表を作るために使う。
 */
export function islandNameFromFile(relPath: string): string {
  const base = relPath.replaceAll("\\", "/").replace(/^.*\//u, "");
  const name = base.replace(/\.(?:tsx|ts|jsx|js)$/u, "");
  if (!ISLAND_NAME.test(name)) {
    throw new Error(`invalid island file name: ${relPath}`);
  }
  return name;
}

/**
 * Island を定義する。第2引数を省略した場合の開始条件は "load"
 * （即時）であり、従来の明示指定と同じ結果になる。
 */
export function defineIsland<Props extends object>(
  component: ComponentType<Props>,
  options?: { trigger?: HydrateTrigger },
): IslandComponent<Props> {
  const trigger = options?.trigger ?? "load";
  const definition: IslandDefinition<Props> = { component, trigger };
  const Island = Object.assign(
    (props: Props) => {
      const collector = useContext(IslandContext);
      if (collector === null) {
        // クライアント側（または素の描画）：コンポーネントを直接描画する。
        return h(component, props);
      }
      // Children はコンポーネントに props として渡さず、直列化の対象
      // からも外す。SSR では island 要素の中に kamski-children 要素と
      // して描かれる静的コンテンツであり、クライアントでは loader が
      // その DOM をそのまま残す。名前付き slots は持たない。
      const rest: Props & { children?: ComponentChildren } = { ...props };
      const { children } = rest;
      delete rest.children;
      const { id, name, src } = collector.register(definition, rest);
      return h(
        "kamski-island",
        {
          "data-kamski-island": name,
          "data-kamski-id": String(id),
          "data-kamski-src": src,
          "data-kamski-trigger": triggerToString(trigger),
        },
        h(component, rest),
        ...(children === undefined ? [] : [h("kamski-children", null, children)]),
      );
    },
    { definition },
  );
  return Island;
}
