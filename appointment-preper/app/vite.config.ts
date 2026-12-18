// Builds the Appointment Prep scene as ONE self-contained HTML document,
// scene/index.html. The agent installs it with show_scene, path `scene`.
// A scene has no network: every script, style, font and image is inlined.
// Hash routing only (#/ flow, #/gallery). A scene runs in a sandbox: no
// network, no storage, no navigation to another document.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// chalk.js comes from the agent's own copy of the chalk skill, so the scene
// and the skill the model reads are always the same version.
const CHALK = fileURLToPath(
  new URL("../.agents/skills/chalk/assets/chalk.js", import.meta.url),
);
const CHALK_TAG = '<script src="./chalk.js"></script>';

// Inlines chalk.js into <head>, in dev and in the build. In one document a
// <script src> loads nothing, and Chalk.attach has to run before the app.
function inlineChalk(): Plugin {
  return {
    name: "inline-chalk",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        if (!html.includes(CHALK_TAG))
          throw new Error(`index.html must load chalk with ${CHALK_TAG}`);
        // A replacer function, so `$` in chalk.js is not a replacement pattern.
        return html.replace(
          CHALK_TAG,
          () => `<script>${readFileSync(CHALK, "utf8")}</script>`,
        );
      },
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [inlineChalk(), react(), viteSingleFile()],
  build: {
    outDir: "../scene",
    emptyOutDir: true,
    sourcemap: false,
  },
});
