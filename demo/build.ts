import * as esbuild from "esbuild";
import { denoPlugins } from "@luca/esbuild-deno-loader";
import { fromFileUrl } from "@std/path";

const watch = Deno.args.includes("--watch");

// Resolve modules the way Deno does, so the bare "womble" specifiers used
// throughout the demo come from deno.json's import map rather than being
// duplicated here. The config path must be absolute and normalised — the
// plugin's workspace resolver panics on a path containing "..".
const configPath = fromFileUrl(import.meta.resolve("../deno.json"));

const options: Parameters<typeof esbuild.context>[0] = {
  plugins: [...denoPlugins({ configPath })],
  entryPoints: ["demo/client.ts"],
  outfile: "demo/dist/client.js",
  bundle: true,
  format: "esm",
  sourcemap: true,
  logLevel: "info",
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
  esbuild.stop();
}
