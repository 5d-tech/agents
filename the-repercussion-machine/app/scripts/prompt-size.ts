// Prints the agent's always-on prompt size: the prompt the agent sends
// (`scholarPrompt` in ../../src/prompt.ts), the soul prompt, then each
// non-internal skill's heading, description, Directory line and whole body.
// Fails when it grows past its size before the agent was split into skills
// (25,863 bytes: SOUL.md, the old SYSTEM.md and four skills).
// Run with bun: `bun scripts/prompt-size.ts`.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promptSkills, scholarPrompt } from "../../src/prompt.ts";

const BUNDLE = fileURLToPath(new URL("../..", import.meta.url));
const BUDGET = 25_863;

const bytes = (text: string) => Buffer.byteLength(text);

const soul = bytes(readFileSync(join(BUNDLE, "SOUL.md"), "utf8"));
for (const skill of promptSkills(BUNDLE))
  console.log(
    `${skill.name.padEnd(22)} ${String(bytes(skill.block)).padStart(6)}${skill.internal ? "  (internal, not in the prompt)" : ""}`,
  );
console.log(`${"SOUL.md".padEnd(22)} ${String(soul).padStart(6)}`);
const total = bytes(scholarPrompt(BUNDLE));
console.log(
  `${"always on".padEnd(22)} ${String(total).padStart(6)}  budget ${BUDGET}`,
);
if (total > BUDGET) {
  console.error(`The prompt is ${total - BUDGET} bytes over budget.`);
  process.exit(1);
}
