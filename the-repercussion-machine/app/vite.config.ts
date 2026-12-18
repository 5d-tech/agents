import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

/**
 * KaTeX's and Fontsource's stylesheets list each font as woff2 and woff (and
 * ttf). Every browser that runs a scene reads woff2, and the scene inlines
 * every font it lists, so keep only woff2.
 */
const woff2Only: Plugin = {
  name: "woff2-only",
  enforce: "pre",
  transform(code, id) {
    if (!/(?:katex[^/]*|@fontsource\/.*)\.css$/.test(id)) return;
    return code.replace(
      /,\s*url\([^)]+\.(?:woff|ttf)\) format\(["'](?:woff|truetype)["']\)/g,
      "",
    );
  },
};

/**
 * The scene ships as one document, where `<script src="./chalk.js">` would
 * load nothing, so put the chalk skill's chalk.js inside the script element.
 * It runs in `pnpm dev` too. The bundle keeps one copy, in the chalk skill.
 */
const inlineChalk: Plugin = {
  name: "inline-chalk",
  transformIndexHtml: {
    order: "pre",
    handler: (html) =>
      html.replace(
        '<script src="./chalk.js"></script>',
        () =>
          `<script>${readFileSync(
            new URL("../.agents/skills/chalk/assets/chalk.js", import.meta.url),
            "utf8",
          )}</script>`,
      ),
  },
};

// `pnpm build` writes the scene as one self-contained HTML document into the
// study-scene skill (../.agents/skills/study-scene/assets/scene/index.html),
// which the agent installs with show_scene. A scene has no network, so every
// script, style, font and image is inlined. Only index.html is built;
// playground.html is for `pnpm dev`.
export default defineConfig({
  base: "./",
  plugins: [inlineChalk, woff2Only, react(), viteSingleFile()],
  build: {
    outDir: "../.agents/skills/study-scene/assets/scene",
    emptyOutDir: true,
    sourcemap: false,
  },
});
