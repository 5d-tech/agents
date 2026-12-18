// Builds a scene into one document: the CSS and scripts an entry page links
// are inlined, so the scene is a single `html` install that runs on every
// host. Nothing in it loads from the network.
//
// Links in the entry are resolved relative to the entry's folder, except
// those starting with `@engine/`, which resolve into engine/stage/. That's how
// an agent's or the onboarding's page pulls in the engine's kit and runtime.
// `@engine/runtime/three.js` (or a relative path ending in runtime/three.js
// inside engine/stage) is bundled with three.js first, and shipped gzipped.
// `@engine/runtime/matter.js` is bundled with Matter.js.
//
// Then, so the page travels inline in its installation (a bundle's text is
// capped at 1 MiB, Portal.md "Scene bundles") and the scene needs one upload
// at most:
//   - every @font-face moves to `scene/faces.css` beside the page (one file,
//     the fonts in it as data, with their licences), which the page links;
//   - a <meta name="scene-asset" content="path"> gets the file as data;
//   - the page's own scripts and styles are packed into one compressed
//     block, unpacked as the page parses (unpack.js): each script still runs
//     where it was, in order.
// The page must come out under `PAGE_MAX` bytes; the build fails otherwise.

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, join, relative } from "node:path";
import { deflateRawSync, gzipSync } from "node:zlib";

/** The most the page may weigh, inline in a bundle (1 MiB for all its
 * text, with room for the rest). */
export const PAGE_MAX = 1_000_000;

/** engine/stage/, where `@engine/` links point. */
export const ENGINE_STAGE = join(import.meta.dir, "..", "stage");
const THREE_ENTRY = join(ENGINE_STAGE, "runtime", "three.js");
const MATTER_ENTRY = join(ENGINE_STAGE, "runtime", "matter.js");

/** An entry and what it imports, bundled to one minified script. */
async function bundled(entry: string): Promise<string> {
  const built = await Bun.build({
    entrypoints: [entry],
    format: "iife",
    minify: true,
    target: "browser",
  });
  const bundle = built.outputs[0];
  if (!built.success || !bundle)
    throw new Error(`could not bundle ${entry}: ${built.logs.join("\n")}`);
  return bundle.text();
}

/** A link's file on disk. */
function resolveLink(entryDir: string, link: string): string {
  return link.startsWith("@engine/")
    ? join(ENGINE_STAGE, link.slice("@engine/".length))
    : join(entryDir, link);
}

/** three.js and its addons, bundled to one minified script, gzipped as base64,
 * with the loader that unpacks it in the browser. It's most of the scene's
 * weight, and a scene's HTML is capped at 1 MiB. `window.THREE_READY`
 * resolves once `THREE` is there. */
async function packedThree(): Promise<string> {
  const built = await Bun.build({
    entrypoints: [THREE_ENTRY],
    format: "iife",
    minify: true,
    target: "browser",
  });
  const bundle = built.outputs[0];
  if (!built.success || !bundle)
    throw new Error(`could not bundle three.js: ${built.logs.join("\n")}`);
  const packed = Buffer.from(
    gzipSync(Buffer.from(await bundle.text()), { level: 9 }),
  ).toString("base64");
  const unpack = `window.THREE_READY = (async () => {
  const b64 = document.getElementById("three-gz").textContent.trim();
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const s = document.createElement("script");
  s.textContent = await new Response(stream).text();
  document.head.append(s);
  s.remove();
  if (!window.THREE) throw new Error("three.js did not load");
  return window.THREE;
})();
window.THREE_READY.catch((e) => console.error(e));`;
  return `<script type="application/octet-stream" id="three-gz">${packed}</script>\n<script>\n${unpack}</script>`;
}

/** three.js's own exports, as `import … from "three"` in a module script
 * reads them: from the page's `window.THREE` (runtime/three.js), so three.js
 * is in the scene once. */
async function threeShim(): Promise<string> {
  const names = Object.keys(await import("three")).filter(
    (n) => /^[A-Za-z_$][\w$]*$/.test(n) && n !== "default",
  );
  return `const T = window.THREE;\n${names.map((n) => `export const ${n} = T.${n};`).join("\n")}\nexport default T;`;
}

/** A module script (`<script type="module" src>`), bundled with what it
 * imports (three.js addons, postprocessing, …). Every import of "three"
 * reads the page's one three.js. It runs once three.js has loaded. */
async function bundledModule(entry: string): Promise<string> {
  const shim = await threeShim();
  const built = await Bun.build({
    entrypoints: [entry],
    format: "iife",
    minify: true,
    target: "browser",
    plugins: [
      {
        name: "page-three",
        setup(b) {
          b.onResolve({ filter: /^three$/ }, () => ({
            path: "three",
            namespace: "page-three",
          }));
          b.onLoad({ filter: /.*/, namespace: "page-three" }, () => ({
            contents: shim,
            loader: "js",
          }));
        },
      },
    ],
  });
  const bundle = built.outputs[0];
  if (!built.success || !bundle)
    throw new Error(`could not bundle ${entry}: ${built.logs.join("\n")}`);
  const body = (await bundle.text()).replaceAll("</script", "<\\/script");
  return `window.THREE_READY.then(() => {\n${body}\n}).catch((e) => console.error(e));`;
}

/** The media type of a file the page carries as data, by its extension. */
const MIME = new Map([
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".svg", "image/svg+xml"],
]);
const dataUri = async (file: string) =>
  `data:${MIME.get(extname(file)) ?? "application/octet-stream"};base64,${(await readFile(file)).toString("base64")}`;

/** A stylesheet's @font-face rules, taken out, with their files as data
 * (their urls are relative to the page, in `pageDir`). */
async function takeFaces(css: string, pageDir: string) {
  const faces: string[] = [];
  for (const m of css.match(/@font-face\s*\{[^}]*\}/g) ?? []) {
    let face = m;
    for (const u of [...m.matchAll(/url\("?([\w./-]+)"?\)/g)]) {
      const file = join(pageDir, u[1] ?? "");
      face = face.replace(u[0], `url(${await dataUri(file)})`);
    }
    faces.push(face);
  }
  const rest = css.replace(/@font-face\s*\{[^}]*\}/g, "");
  return { faces, rest };
}

/** The licences beside a stylesheet's fonts, as comments. */
async function licences(dirs: Set<string>): Promise<string> {
  let out = "";
  for (const dir of dirs)
    for (const f of (await readdir(dir).catch((): string[] => [])).sort())
      if (/OFL\.txt$/.test(f))
        out += `/* ${f}\n${(await readFile(join(dir, f), "utf8")).replaceAll("*/", "* /")}\n*/\n`;
  return out;
}

/** The page's scripts and styles in one compressed block, unpacked as it
 * parses (unpack.js). Scripts keep their places; three.js's own pack and
 * loader stay as they are. */
async function packPage(html: string): Promise<string> {
  const css: string[] = [];
  let out = html.replace(/<style>([\s\S]*?)<\/style>/g, (_, s: string) => {
    css.push(s.replace(/\/\*[\s\S]*?\*\//g, ""));
    return "";
  });
  const js: string[] = [];
  const tx = new Bun.Transpiler({ loader: "js", minifyWhitespace: true });
  out = out.replace(/<script>\n([\s\S]*?)<\/script>/g, (all, s: string) => {
    if (s.startsWith("window.THREE_READY = (async")) return all;
    js.push(tx.transformSync(s.replaceAll("<\\/script", "</script")));
    return `<script>__scenePack(${js.length - 1})</script>`;
  });
  const packed = deflateRawSync(
    Buffer.from(JSON.stringify({ css: css.join("\n"), js })),
    { level: 9 },
  ).toString("base64");
  const unpack = (await bundled(join(import.meta.dir, "unpack.js"))).replaceAll(
    "</script",
    "<\\/script",
  );
  return out.replace(
    /<head>\n/,
    () =>
      `<head>\n<script type="application/octet-stream" id="scene-pack">${packed}</script>\n<script>\n${unpack}</script>\n`,
  );
}

/** Inlines `entry` (an HTML page) and writes it to `outFile`, with its fonts
 * in `scene/faces.css` beside it. Returns the page's size in bytes. */
export async function buildStage(
  entry: string,
  outFile: string,
): Promise<number> {
  const entryDir = dirname(entry);
  let html = await readFile(entry, "utf8");
  html = html.replace(/<!-- build: [\s\S]*?-->\n/g, "");

  const faces: string[] = [];
  const fontDirs = new Set<string>();
  for (const m of [
    ...html.matchAll(/<link rel="stylesheet" href="([\w@./-]+\.css)">/g),
  ]) {
    const file = resolveLink(entryDir, m[1] ?? "");
    const taken = await takeFaces(await readFile(file, "utf8"), entryDir);
    if (taken.faces.length) {
      faces.push(...taken.faces);
      fontDirs.add(dirname(file));
      fontDirs.add(join(dirname(file), "fonts"));
    }
    html = html.replace(m[0], () => `<style>\n${taken.rest}</style>`);
  }
  for (const m of [
    ...html.matchAll(
      /<meta name="scene-asset" data-name="([\w-]+)" content="([\w@./-]+)">/g,
    ),
  ]) {
    const uri = await dataUri(resolveLink(entryDir, m[2] ?? ""));
    html = html.replace(
      m[0],
      () => `<meta name="scene-asset" data-name="${m[1]}" content="${uri}">`,
    );
  }
  for (const m of [
    ...html.matchAll(
      /<script type="module" src="([\w@./-]+\.[jt]s)"><\/script>/g,
    ),
  ]) {
    const js = await bundledModule(resolveLink(entryDir, m[1] ?? ""));
    html = html.replace(m[0], () => `<script>\n${js}</script>`);
  }
  for (const m of [
    ...html.matchAll(/<script src="([\w@./-]+\.js)"><\/script>/g),
  ]) {
    const file = resolveLink(entryDir, m[1] ?? "");
    if (file === THREE_ENTRY) {
      const three = await packedThree();
      html = html.replace(m[0], () => three);
      continue;
    }
    // Matter.js (and anything else a runtime file imports) is bundled first.
    if (file === MATTER_ENTRY) {
      const js = (await bundled(MATTER_ENTRY)).replaceAll(
        "</script",
        "<\\/script",
      );
      html = html.replace(m[0], () => `<script>\n${js}</script>`);
      continue;
    }
    // A literal "</script" inside a script would end it early.
    const js = (await readFile(file, "utf8")).replaceAll(
      "</script",
      "<\\/script",
    );
    html = html.replace(m[0], () => `<script>\n${js}</script>`);
  }
  if (/<(link|script)[^>]+(src|href)=/.test(html))
    throw new Error(
      `${relative(process.cwd(), entry)} still references an outside file`,
    );

  html = await packPage(html);
  if (faces.length) {
    const scene = join(dirname(outFile), "scene");
    await mkdir(scene, { recursive: true });
    await writeFile(
      join(scene, "faces.css"),
      `/* The scene's faces, as data (built from the page's stylesheets). */\n${faces.join("\n")}\n${await licences(fontDirs)}`,
    );
    html = html.replace(
      /<\/head>/,
      () => `<link rel="stylesheet" href="faces.css">\n</head>`,
    );
  }
  const size = Buffer.byteLength(html);
  if (size > PAGE_MAX)
    throw new Error(
      `${relative(process.cwd(), entry)}: the page is ${size} bytes, over ${PAGE_MAX} (it must travel inline in its bundle)`,
    );
  await mkdir(dirname(outFile), { recursive: true });
  await writeFile(outFile, html);
  return size;
}
