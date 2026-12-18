// Components stay independent: a file in src/components/<name>/ may only
// import from its own folder (or packages). Pages compose components.
//   node scripts/check-boundaries.mjs   (part of `pnpm lint`)
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

const root = resolve(import.meta.dirname, "../src/components");
const IMPORT =
  /(?:import|export)[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]|import\s+['"]([^'"]+)['"]/g;

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (/\.(tsx?|jsx?|css)$/.test(name)) yield path;
  }
}

const problems = [];
for (const file of files(root)) {
  const component = relative(root, file).split(sep)[0];
  const source = readFileSync(file, "utf8");
  for (const m of source.matchAll(IMPORT)) {
    const spec = m[1] ?? m[2] ?? m[3];
    if (!spec.startsWith(".")) continue;
    const target = relative(root, resolve(dirname(file), spec)).split(sep)[0];
    if (target !== component)
      problems.push(
        `${relative(process.cwd(), file)}: imports "${spec}" from outside ${component}/`,
      );
  }
}

if (problems.length) {
  console.error(
    "Components must not import each other (compose them in a page instead):",
  );
  for (const p of problems) console.error("  " + p);
  process.exit(1);
}

// /Designs is a local, git-ignored folder, so the app never reads it: the
// scripts in scripts/ turn it into committed assets under src/.
const src = resolve(import.meta.dirname, "../src");
const designs = [];
for (const file of files(src)) {
  if (/\bDesigns\//.test(readFileSync(file, "utf8")))
    designs.push(relative(process.cwd(), file));
}
if (designs.length) {
  console.error(
    "The app must not reference /Designs (build its assets with scripts/ instead):",
  );
  for (const d of designs) console.error(`  ${d}`);
  process.exit(1);
}
console.log("Component boundaries OK.");
