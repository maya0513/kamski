export function navigationSpread(args: {
  navigation: boolean;
  loaderSrc: string | undefined;
  islandCount: number;
}): { navigationSrc?: string } {
  if (args.navigation && args.loaderSrc !== undefined && args.islandCount === 0) {
    return { navigationSrc: args.loaderSrc };
  }
  return {};
}
