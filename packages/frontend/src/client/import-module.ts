export type ImportModule = (src: string) => Promise<unknown>;

export async function importModuleBySrc(src: string): Promise<unknown> {
  const mod: unknown = await import(src);
  return mod;
}
