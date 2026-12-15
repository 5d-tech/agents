// Builds the canvas into one HTML document, dist/canvas.html: the shell from
// canvas/index.html, with the styles and the bundled script inline. One
// document runs on every client; a multi-file scene does not.
//
// Also builds each library in canvas/libraries/ into dist/libraries/, which
// morphy sends to a conversation the first time a canvas script uses it.

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const canvas = join(root, "canvas");

const build = await Bun.build({
  entrypoints: [join(canvas, "src", "main.ts")],
  target: "browser",
  format: "iife",
  minify: true,
});
if (!build.success) {
  for (const log of build.logs) console.error(log);
  process.exit(1);
}
const output = build.outputs[0];
if (!output) throw new Error("the canvas build wrote nothing");
// A closing script tag inside the code would end the inline script early.
const script = (await output.text()).replaceAll("</script", "<\\/script");
const styles = await readFile(join(canvas, "styles.css"), "utf8");
const template = await readFile(join(canvas, "index.html"), "utf8");

const html = template
  .split("/*CANVAS_CSS*/")
  .join(styles)
  .split("/*CANVAS_JS*/")
  .join(script);
await mkdir(join(root, "dist"), { recursive: true });
await writeFile(join(root, "dist", "canvas.html"), html);
console.log(`dist/canvas.html: ${(html.length / 1024).toFixed(1)} KiB`);

const libraries = join(canvas, "libraries");
await mkdir(join(root, "dist", "libraries"), { recursive: true });
for (const file of await readdir(libraries)) {
  if (!file.endsWith(".ts")) continue;
  const library = await Bun.build({
    entrypoints: [join(libraries, file)],
    target: "browser",
    format: "iife",
    minify: true,
  });
  const built = library.outputs[0];
  if (!library.success || !built) {
    for (const log of library.logs) console.error(log);
    process.exit(1);
  }
  const name = file.replace(/\.ts$/, "");
  const source = await built.text();
  await writeFile(join(root, "dist", "libraries", `${name}.js`), source);
  console.log(
    `dist/libraries/${name}.js: ${(source.length / 1024).toFixed(1)} KiB`,
  );
}
