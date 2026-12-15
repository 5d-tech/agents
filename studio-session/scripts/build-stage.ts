// Builds the scene into one document, dist/stage.html: the stylesheets and
// scripts that stage/index.html links are inlined from stage/, so nothing loads
// from outside. It is the bundle's index.html (studio.ts), or a single
// `html` install when there is no kit; either way capped at 1 MiB.

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
/** Reads a file from stage/. */
const src = (file: string) => readFile(join(root, "stage", file), "utf8");

let html = await src("index.html");
for (const file of [
  ...html.matchAll(/<link rel="stylesheet" href="([\w/.-]+\.css)">/g),
].map((m) => m[1] as string)) {
  // themes.css is written by another worker: until it lands, no themes.
  const css = await src(file).catch((e) => {
    if (file === "themes.css") return "";
    throw e;
  });
  html = html.replace(
    `<link rel="stylesheet" href="${file}">`,
    () => `<style>\n${css}</style>`,
  );
}
/** The beat module for the browser: `window.Beat` (apply, applyAll, parseBeat,
 * emptyBeat and the limits), built from the harness's own beat.ts so the
 * scene and the harness apply ops with the same code. */
async function beatScript(): Promise<string> {
  const entry = join(root, "dist", ".beat-entry.ts");
  await mkdir(join(root, "dist"), { recursive: true });
  await writeFile(
    entry,
    `import * as Beat from "../harness/src/beat.ts";\n(window as any).Beat = Beat;\n`,
  );
  const out = await Bun.build({ entrypoints: [entry], format: "iife" });
  if (!out.success) throw new Error(out.logs.join("\n"));
  const bundle = out.outputs[0];
  if (!bundle) throw new Error("the beat bundle produced no output");
  return bundle.text();
}

/** The MP3 encoder for the export (`window.lamejs`): LAME's JavaScript port,
 * unmodified, with its licence notice kept beside it in the built page. */
const lameScript = async () =>
  `/* @breezystack/lamejs 1.2.7, a JavaScript port of LAME. LGPL-3.0:
   https://www.gnu.org/licenses/lgpl-3.0.html. Source and the unmodified
   build: https://www.npmjs.com/package/@breezystack/lamejs */\n` +
  (await readFile(
    join(
      root,
      "node_modules",
      "@breezystack",
      "lamejs",
      "dist",
      "lamejs.iife.js",
    ),
    "utf8",
  ));

/** The files a script tag names: `beat.js` is built, `lame.js` is the
 * encoder, `dir/*.js` is every script in that folder in name order (none is
 * fine), anything else a file. */
async function scriptFiles(spec: string): Promise<string[]> {
  if (!spec.includes("*")) return [spec];
  const dir = spec.slice(0, spec.lastIndexOf("/"));
  const names = await readdir(join(root, "stage", dir)).catch(() => []);
  return names
    .filter((n) => n.endsWith(".js"))
    .sort()
    .map((n) => `${dir}/${n}`);
}

for (const tag of [
  ...html.matchAll(/<script src="([\w/.*-]+\.js)"><\/script>/g),
]) {
  const files = await scriptFiles(tag[1] as string);
  const parts = await Promise.all(
    files.map((file) =>
      file === "beat.js"
        ? beatScript()
        : file === "lame.js"
          ? lameScript()
          : src(file),
    ),
  );
  // A literal "</script" inside a script would end it early.
  const scripts = parts
    .map(
      (js) => `<script>\n${js.replaceAll("</script", "<\\/script")}</script>`,
    )
    .join("\n");
  html = html.replace(tag[0], () => scripts);
}
if (/<(link|script)[^>]+(src|href)=/.test(html))
  throw new Error("the scene still references an outside file");

await mkdir(join(root, "dist"), { recursive: true });
await writeFile(join(root, "dist", "stage.html"), html);
console.log(
  `dist/stage.html: ${(Buffer.byteLength(html) / 1024).toFixed(1)} KiB`,
);
