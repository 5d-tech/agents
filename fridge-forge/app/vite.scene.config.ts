import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// Builds the agent's kitchen scene into ../scene/kitchen, which the harness
// installs with setScene at the start of every chat.
//
// Scene sandbox rules (Portal scene hosting): one HTML entry, relative
// URLs, no CDNs or remote requests, only a fixed list of file extensions
// (no .riv, so ChefAvatar inlines it), opaque origin.
//
// Load time: a host serves every scene request fresh (no cache), and each
// one costs a round trip, so the build keeps the requests few and small:
//  - the JS and CSS go inside index.html: one request, not two in a row;
//  - the Rive runtime is not in the bundle. A host gzips text but not wasm,
//    so the build writes it gzipped (2.3 MB to 0.9 MB) to
//    ../scene/rive.wasm.gz; the harness publishes it as a session file and
//    the scene unpacks it (riveRuntime.ts).
const root = resolve(import.meta.dirname, "scene-entry");
const outDir = resolve(import.meta.dirname, "../scene/kitchen");
const RIVE_WASM_GZ = resolve(import.meta.dirname, "../scene/rive.wasm.gz");

// The sandboxed scene has an opaque origin; `crossorigin` on same-bundle
// scripts would turn them into CORS requests, so drop it.
const noCrossorigin = (): Plugin => ({
  name: "scene-no-crossorigin",
  transformIndexHtml: (html) => html.replace(/\s+crossorigin(="[^"]*")?/g, ""),
});

/** Text that would end or change an inline <script> or <style> early. */
const UNSAFE_INLINE = /<\/(script|style)|<!--/i;

/** An emitted asset's text. */
const assetText = (source: string | Uint8Array): string =>
  source instanceof Uint8Array ? new TextDecoder().decode(source) : source;

/** Moves the entry's JS and CSS chunks into index.html. */
const inlineEntry = (): Plugin => ({
  name: "scene-inline-entry",
  enforce: "post",
  generateBundle(_options, bundle) {
    const html = bundle["index.html"];
    if (html?.type !== "asset")
      throw new Error("scene build: no index.html to inline into");
    let page = assetText(html.source);
    for (const [file, out] of Object.entries(bundle)) {
      const text =
        out.type === "chunk"
          ? out.code
          : file.endsWith(".css")
            ? assetText(out.source)
            : undefined;
      if (text === undefined) continue;
      if (UNSAFE_INLINE.test(text))
        throw new Error(`scene build: ${file} cannot be inlined safely`);
      const tag =
        out.type === "chunk"
          ? new RegExp(`<script type="module" src="\\./${file}"></script>`)
          : new RegExp(`<link rel="stylesheet" href="\\./${file}">`);
      if (!tag.test(page))
        throw new Error(`scene build: index.html does not load ${file}`);
      page = page.replace(tag, () =>
        out.type === "chunk"
          ? `<script type="module">${text}</script>`
          : `<style>${text}</style>`,
      );
      delete bundle[file];
    }
    html.source = page;
  },
});

/** Writes Rive's runtime, gzipped, beside the scene folder. */
const gzipRiveRuntime = (): Plugin => ({
  name: "scene-rive-runtime-gz",
  apply: "build",
  closeBundle() {
    const wasm = createRequire(import.meta.url).resolve(
      "@rive-app/webgl2/rive.wasm",
    );
    writeFileSync(RIVE_WASM_GZ, gzipSync(readFileSync(wasm), { level: 9 }));
  },
});

export default defineConfig({
  root,
  base: "./",
  publicDir: false,
  plugins: [react(), noCrossorigin(), inlineEntry(), gzipRiveRuntime()],
  assetsInclude: ["**/*.riv"],
  // The script runs inline, so an asset's URL is relative to the document,
  // not to a script file under assets/.
  experimental: {
    renderBuiltUrl: (filename, { hostType }) =>
      hostType === "js"
        ? {
            runtime: `new URL(${JSON.stringify(filename)}, document.baseURI).href`,
          }
        : { relative: true },
  },
  build: {
    outDir,
    emptyOutDir: true,
    sourcemap: false,
    modulePreload: false,
    assetsInlineLimit: 0,
    cssCodeSplit: false,
  },
});
