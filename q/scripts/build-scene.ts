// Bundle the local, pinned parser into the scene; no runtime CDN or network dependency.
const result = await Bun.build({
  entrypoints: ["scene/terminal.js"],
  target: "browser",
  format: "esm",
  minify: true,
});
if (!result.success)
  throw new AggregateError(result.logs, "Scene bundle failed");
await Bun.write("scene/terminal.bundle.js", await result.outputs[0]!.text());

export {};
