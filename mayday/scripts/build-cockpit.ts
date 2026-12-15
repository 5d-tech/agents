// Builds the cockpit into a scene bundle folder, dist/cockpit/: the shell
// from cockpit/index.html as `index.html`, the styles as `styles.css`, and
// the bundled script as `cockpit.js`. The agent reads the folder once at
// start and sends it as a bundle `setScene`; the script, the one large
// file, goes to each session as a session file (src/scene-files.ts). The
// folder also opens straight from disk: the script is a classic one, not a
// module, so `file://` loads it. Tests build into a temp folder with
// `buildCockpit`.

import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const cockpit = join(root, "cockpit");

/** Builds the cockpit bundle into `out` (emptied first) and returns the
 * script's size in bytes. Throws when the script does not build. */
export async function buildCockpit(out: string): Promise<number> {
  const build = await Bun.build({
    entrypoints: [join(cockpit, "src", "main.ts")],
    target: "browser",
    format: "iife",
    minify: true,
  });
  const output = build.outputs[0];
  if (!build.success || !output)
    throw new Error(`the cockpit build failed: ${build.logs.join("\n")}`);
  const script = await output.text();
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await copyFile(join(cockpit, "index.html"), join(out, "index.html"));
  await copyFile(join(cockpit, "styles.css"), join(out, "styles.css"));
  await writeFile(join(out, "cockpit.js"), script);
  return Buffer.byteLength(script);
}

if (import.meta.main) {
  const bytes = await buildCockpit(join(root, "dist", "cockpit"));
  console.log(`dist/cockpit/cockpit.js: ${(bytes / 1024).toFixed(1)} KiB`);
}
