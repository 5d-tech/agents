// The Scholar's system prompt, rendered the way agentist (the managed
// harness this agent was written for) rendered it: SOUL.md, then each skill
// that is not `metadata.internal`, in name order, with its heading,
// description, Directory line and whole body. The skills are written for
// that: the orchestrator and the foundations are always in the prompt, and
// the routing table marks the internal capabilities *(file)*, which the
// model reads with `cat` when it needs one. Pi gets no skill folders, so it
// does not list the skills a second time.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSkillFrontmatter } from "@axe-protocol/core";

/** The skills folder, relative to the agent folder. */
export const SKILLS_ROOT = ".agents/skills";

/** One skill as it stands in the prompt. */
export type PromptSkill = {
  name: string;
  internal: boolean;
  /** The heading, description, Directory line and body. */
  block: string;
};

/** Every skill under the skills folder, internal ones included, by name. */
export function promptSkills(bundleRoot: string): PromptSkill[] {
  const root = join(bundleRoot, SKILLS_ROOT);
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) => {
      const file = join(root, entry.name, "SKILL.md");
      if (!existsSync(file)) return [];
      const skill = parseSkillFrontmatter(readFileSync(file, "utf8"));
      const name = skill.name ?? entry.name;
      const block = [
        `## ${name}`,
        skill.description ?? "",
        `Directory: ${SKILLS_ROOT}/${entry.name}/`,
        "",
        skill.body,
      ]
        .join("\n")
        .trim();
      return [{ name, internal: skill.internal, block }];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** SOUL.md, then the skills that are always on. */
export function scholarPrompt(bundleRoot: string): string {
  const soul = readFileSync(join(bundleRoot, "SOUL.md"), "utf8").trim();
  const skills = promptSkills(bundleRoot)
    .filter((skill) => !skill.internal)
    .map((skill) => skill.block);
  return [
    soul,
    "# Skills\n\nThese skills are always in force. A skill's relative paths are inside its Directory, under the agent folder (your working directory).",
    ...skills,
  ].join("\n\n");
}
