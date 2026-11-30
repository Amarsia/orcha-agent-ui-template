import { build } from "esbuild";
import { orchaPlugin } from "orchajs/esbuild";

await build({
  entryPoints: ["server/index.ts"],
  outfile: "dist/server.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: process.argv.includes("--sourcemap"),
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
  },
  plugins: [orchaPlugin()],
});

console.log("Built dist/server.mjs");
