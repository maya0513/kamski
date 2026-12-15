export function ogResvgTypesSource(): string {
  return [
    "export function initWasm(input: unknown): Promise<void>;",
    "export class Resvg {",
    "  constructor(",
    "    svg: string,",
    "    options: {",
    "      font: {",
    "        loadSystemFonts: boolean;",
    "        fontBuffers: readonly Uint8Array[];",
    "        defaultFontFamily: string;",
    "        sansSerifFamily: string;",
    "      };",
    "    },",
    "  );",
    "  render(): { asPng(): Uint8Array };",
    "}",
    "",
  ].join("\n");
}

export function ogWasmTypesSource(): string {
  return [
    'declare module "*.wasm" {',
    "  const wasm: WebAssembly.Module;",
    "  export default wasm;",
    "}",
    "",
  ].join("\n");
}
