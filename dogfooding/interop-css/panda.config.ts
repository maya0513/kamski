import { defineConfig } from "@pandacss/dev";

export default defineConfig({
  include: ["./routes/**/*.tsx", "./islands/**/*.tsx"],
  outdir: "styled-system",
  preflight: false,
});
