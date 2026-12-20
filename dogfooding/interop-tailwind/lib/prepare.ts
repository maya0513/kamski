import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { definePreparePlugin } from "@kamski-js/frontend";

const execFileAsync = promisify(execFile);

export const tailwindPrepare = definePreparePlugin({
  inputs: ["styles/**/*.css", "routes/**/*.tsx", "islands/**/*.tsx"],
  outputs: ["public/style.css"],
  generate: async ({ root }) => {
    await execFileAsync(
      process.execPath,
      [
        join(root, "node_modules/@tailwindcss/cli/dist/index.mjs"),
        "-i",
        "styles/input.css",
        "-o",
        "public/style.css",
      ],
      { cwd: root },
    );
  },
});
