// Builds the board component into one file for the chalk skill:
//   ../skills/chalk/assets/chalk.js   defines window.Chalk (src/embed/index.ts)
// The skill ships the built file, so a test (tests/embed.test.ts)
// rebuilds it and fails when the checked-in copy is out of date.
//
// Run: bun scripts/build-embed.ts [--check]

const root = new URL("../", import.meta.url);
const path = (p: string) => Bun.fileURLToPath(new URL(p, root));
export const OUT = path("../skills/chalk/assets/chalk.js");

const BANNER = `/* chalk.js: a chalk board for any scene. Built from chalk/engine.
   Handwriting uses glyph strokes from "EMS Readability" by Sheldon B. Michaels
   (SVG conversion by Windell H. Oskay), a derivative of Source Sans Pro by
   Paul D. Hunt / Adobe. SIL Open Font License 1.1: https://openfontlicense.org */
`;

export async function buildEmbed(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [path("src/embed/index.ts")],
    target: "browser",
    format: "iife",
    minify: true,
  });
  if (!result.success || !result.outputs[0])
    throw new Error(`embed build failed:\n${result.logs.join("\n")}`);
  return BANNER + (await result.outputs[0].text());
}

if (import.meta.main) {
  const js = await buildEmbed();
  if (process.argv.includes("--check")) {
    const current = await Bun.file(OUT)
      .text()
      .catch(() => "");
    if (current !== js) {
      console.error("chalk.js is out of date: run bun run build");
      process.exit(1);
    }
    console.log("chalk.js is up to date");
  } else {
    await Bun.write(OUT, js);
    console.log(`chalk.js ${(js.length / 1024).toFixed(1)} KiB`);
  }
}
