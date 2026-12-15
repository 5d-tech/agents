// Builds the two models' instructions from the bundle's markdown, so the
// words stay editable as SOUL.md, SYSTEM.md and the skills.
//
// - Main lane (recipes): SOUL.md + SYSTEM.md + the fridge-forge-scene skill.
//   All three apply on every turn, so they are inlined rather than left for
//   the model to look up.
// - Fast lane (gossip): Big Mama's voice from SOUL.md + the kitchen-gossip
//   skill. It never sees the recipe instructions, which keeps it quick.

import { readFile } from "node:fs/promises";
import { join } from "node:path";

const stripFrontmatter = (md: string) =>
  md.replace(/^---\n[\s\S]*?\n---\n/, "").trim();

export type Prompts = { main: string; gossip: string };

export async function loadPrompts(root: string): Promise<Prompts> {
  const read = (path: string) => readFile(join(root, path), "utf8");
  const [soul, system, scene, gossip] = await Promise.all([
    read("SOUL.md"),
    read("SYSTEM.md"),
    read(".agents/skills/fridge-forge-scene/SKILL.md"),
    read(".agents/skills/kitchen-gossip/SKILL.md"),
  ]);
  return {
    main: [
      soul.trim(),
      system.trim(),
      `# Kitchen Scene\n\n${stripFrontmatter(scene)}`,
    ].join("\n\n---\n\n"),
    gossip: [
      soul.trim(),
      `# Kitchen gossip\n\n${stripFrontmatter(gossip)}`,
    ].join("\n\n---\n\n"),
  };
}
