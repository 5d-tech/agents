// SYSTEM.md tells June which selectors chalk can point at. A component that
// loses or renames its id would leave June pointing at nothing, so each fixed
// selector in that table must still be an `id` in the scene app's source.
// Selectors with a placeholder (`#question-<id>`) are built from data, and
// are left out.

import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");

/** Ids that a component derives from its own `id` prop, so they are not
 * written out in the source: `<RepeatableRows id="meds">` renders the add
 * button as `meds-add`. */
const DERIVED = new Map([["meds-add", 'id="meds"']]);

/** The fixed `#selectors` of the "What you can point at" table. */
function documentedIds(): string[] {
  const system = readFileSync(join(root, "SYSTEM.md"), "utf8");
  const table = system.split("**What you can point at.**")[1]?.split("\n\n")[1];
  if (!table) throw new Error('SYSTEM.md has no "What you can point at" table');
  const ids = new Set<string>();
  for (const row of table.split("\n").filter((line) => line.startsWith("|")))
    for (const [, id] of row.matchAll(/`#([a-z0-9-]+)`/g)) if (id) ids.add(id);
  return [...ids];
}

/** Every .tsx file under app/src, joined. */
function appSource(): string {
  const dir = join(root, "app", "src");
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".tsx"))
    .map((path) => readFileSync(join(dir, path), "utf8"))
    .join("\n");
}

test("every fixed selector in SYSTEM.md is an id in the scene app", () => {
  const ids = documentedIds();
  expect(ids.length).toBeGreaterThan(30);
  const source = appSource();
  const missing = ids.filter(
    (id) => !source.includes(DERIVED.get(id) ?? `id="${id}"`),
  );
  expect(missing).toEqual([]);
});
