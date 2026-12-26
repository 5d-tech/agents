// Two portable Bun entrypoints; rebuilding needs only the shipped source and locked dependencies.
import { rm } from "node:fs/promises";
import { parseJsonObjectText } from "@portal-protocol/core/v1";

await import("./build-scene.ts");
await rm(new URL("../dist", import.meta.url), { recursive: true, force: true });
const build = await Bun.build({
  entrypoints: ["src/server.ts", "src/child.ts"],
  outdir: "dist",
  target: "bun",
  sourcemap: "external",
});
if (!build.success) throw new AggregateError(build.logs, "Build failed");
// Keep Q's source in the maps. The dependency sources are available from the locked packages.
for (const output of build.outputs) {
  if (output.kind !== "sourcemap") continue;
  const map = parseJsonObjectText(await output.text());
  if (
    !map ||
    !Array.isArray(map.sources) ||
    !Array.isArray(map.sourcesContent) ||
    map.sources.length !== map.sourcesContent.length
  )
    throw Error(`Invalid source map: ${output.path}`);
  const { sources, sourcesContent } = map;
  map.sourcesContent = sources.map((source, index) =>
    String(source).split("/").includes("node_modules")
      ? ""
      : sourcesContent[index],
  );
  await Bun.write(output.path, JSON.stringify(map));
}
console.log("Built dist/server.js and dist/child.js");
