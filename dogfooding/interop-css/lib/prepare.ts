import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { definePreparePlugin } from "@kamski-js/frontend";

const execFileAsync = promisify(execFile);

export const pandaPrepare = definePreparePlugin({
  inputs: ["panda.config.ts", "routes/**/*.tsx", "islands/**/*.tsx"],
  outputs: ["public/panda.css", "styled-system/css/css.js"],
  generate: async ({ root }) => {
    const panda = join(root, "node_modules/@pandacss/dev/bin.js");
    await execFileAsync(process.execPath, [panda, "codegen"], { cwd: root });
    await execFileAsync(process.execPath, [panda, "cssgen", "--outfile", "public/panda.css"], {
      cwd: root,
    });
  },
});
