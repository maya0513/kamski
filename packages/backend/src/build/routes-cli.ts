import { buildRouteTable } from "./discovery.ts";

const USAGE = "usage: kamski-routes <endpointsDir> <outFile>";

export async function main(argv: readonly string[]): Promise<number> {
  if (argv.length === 1 && (argv[0] === "--help" || argv[0] === "-h")) {
    console.log(USAGE);
    return 0;
  }
  if (argv.length !== 2) {
    console.error(`kamski-routes: expected an endpoints directory and an output file\n${USAGE}`);
    return 1;
  }
  const [endpointsDir, outFile] = argv as [string, string];
  try {
    const entries = await buildRouteTable({ endpointsDir, outFile });
    for (const entry of entries) {
      console.log(`route ${entry.method} ${entry.path} (${entry.file})`);
    }
    console.log(`wrote ${outFile}`);
    return 0;
  } catch (error) {
    console.error(`kamski-routes: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}
