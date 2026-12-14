export async function importModuleBySrc(src: string): Promise<unknown> {
  const mod: unknown = await import(
    /* @vite-ignore */
    src
  );
  return mod;
}
