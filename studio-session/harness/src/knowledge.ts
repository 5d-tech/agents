// What the model can look up: the sound list, the skills, and the artist
// profiles it writes. Everything is read from the bundle or written under
// STATE_ROOT; nothing here touches the beat.

import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { Type } from "@earendil-works/pi-ai";
import {
  defineTool,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { parseJsonText } from "@portal-protocol/core/v1";
import { Value } from "typebox/value";
import { LIVE_SOUNDS } from "./sounds.ts";

/** The synth presets the audio engine plays (stage/audio/engine.js). */
export const SYNTH_PRESETS = [
  "synth:808",
  "synth:sub",
  "synth:bass",
  "synth:keys",
  "synth:piano",
  "synth:pad",
  "synth:strings",
  "synth:pluck",
  "synth:lead",
  "synth:bell",
  "synth:organ",
  "synth:brass",
];

/** A tool result that is just text for the model. */
const said = (text: string) => ({
  content: [{ type: "text" as const, text }],
  details: undefined,
});

/** `kit/index.json`: the samples and the instruments, each with its
 * description. */
const KitEntry = Type.Object({ description: Type.Optional(Type.String()) });
const KitIndex = Type.Object({
  files: Type.Optional(Type.Record(Type.String(), KitEntry)),
  instruments: Type.Optional(Type.Record(Type.String(), KitEntry)),
});

/** The packed kit's index (`kit/index.json`, built by scripts/pack-kit.ts):
 * sample path (without the `samples/` prefix) to its description. A
 * multi-sampled instrument (`piano/grand-piano`) is listed beside the
 * samples, its description starting "instrument:". */
export async function readSampleIndex(
  root: string,
): Promise<Record<string, string>> {
  try {
    const index = parseJsonText(
      await readFile(join(root, "kit", "index.json"), "utf8"),
    );
    if (!Value.Check(KitIndex, index)) return {};
    return Object.fromEntries([
      ...Object.entries(index.files ?? {}).map(([path, f]) => [
        path.replace(/^samples\//, ""),
        f.description ?? "",
      ]),
      ...Object.entries(index.instruments ?? {}).map(([path, f]) => [
        path.replace(/^samples\//, ""),
        `instrument: ${f.description ?? ""}`,
      ]),
    ]);
  } catch {
    return {};
  }
}

/** The `name` and `description` of each skill under .agents/skills, as prompt text. */
export async function skillList(root: string): Promise<string> {
  const dir = join(root, ".agents", "skills");
  const names = await readdir(dir).catch(() => []);
  const lines: string[] = [];
  for (const name of names.sort()) {
    if (name === "find-sound" && !LIVE_SOUNDS) continue;
    const text = await readFile(join(dir, name, "SKILL.md"), "utf8").catch(
      () => "",
    );
    const description = text.match(/^description:\s*(.+)$/m)?.[1];
    if (description) lines.push(`- **${name}**: ${description}`);
  }
  return lines.join("\n");
}

/** Where artist profiles live: `artists/` under STATE_ROOT (else the
 * workspace). On Agency each chat keeps its own state, so this is the chat's
 * copy; research is shared across a person's chats through Agency memory
 * (memory_search / memory_capture, see SYSTEM.md). A profile holds public
 * facts about the artist only, never anything about the person. */
export const profileDir = (cwd: string) =>
  join(process.env.STATE_ROOT || process.env.WORKSPACE_ROOT || cwd, "artists");
/** An artist's name as a file name: lowercase ASCII words joined by
 * hyphens, or a short hash when nothing is left. */
export const slugOf = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) ||
  // A name with no Latin letters or digits (坂本龍一) still needs its own slug.
  `x${Bun.hash(s.trim()).toString(16)}`;

/** list_sounds, read_skill, save_artist_profile and read_artist_profile. */
export function knowledgeTools(root: string, cwd: string): ToolDefinition[] {
  const listSounds = defineTool({
    name: "list_sounds",
    label: "Looking through the sounds",
    description:
      "The sounds you can give a track: every sample in the kit with a one-line description of its character, the real instruments (recorded across the keyboard, for melodic rows), and the synth presets. Pick drum sounds from this list by description; never invent a path.",
    parameters: Type.Object({}),
    async execute() {
      const index = await readSampleIndex(root);
      const list = (instrument: boolean) =>
        Object.entries(index)
          .filter(([, d]) => d.startsWith("instrument: ") === instrument)
          .map(
            ([path, d]) => `samples/${path}: ${d.replace(/^instrument: /, "")}`,
          )
          .join("\n");
      return said(
        `Samples:\n${list(false) || "(none)"}\n\nInstruments (melodic rows; real recordings, play any note):\n${list(true) || "(none)"}\n\nSynth presets: ${SYNTH_PRESETS.join(", ")}`,
      );
    },
  });

  const readSkill = defineTool({
    name: "read_skill",
    label: "Checking my notes",
    description:
      "Read a skill's instructions (SKILL.md) or one of its other files. The skills and when to use each are listed in your instructions.",
    parameters: Type.Object({
      name: Type.String(),
      file: Type.Optional(
        Type.String({
          description: "a file beside SKILL.md, default SKILL.md",
        }),
      ),
    }),
    async execute(_id, p) {
      const base = resolve(root, ".agents", "skills", slugOf(p.name));
      const path = resolve(base, p.file ?? "SKILL.md");
      const isFile =
        path.startsWith(base + sep) &&
        (await stat(path).catch(() => null))?.isFile();
      if (!isFile) {
        const have = await readdir(base).catch(() => null);
        return said(
          have
            ? `No file ${p.file ?? "SKILL.md"}. Files: ${have.join(", ")}`
            : `No skill ${p.name}.`,
        );
      }
      return said(await readFile(path, "utf8"));
    },
  });

  const saveProfile = defineTool({
    name: "save_artist_profile",
    label: "Saving notes on the artist",
    description:
      "Save your research on an artist as Markdown for this chat. Write only public facts about the artist and their music, with sources: never anything about the person you are talking to, their beat or their requests. Returns the file's path.",
    parameters: Type.Object({ slug: Type.String(), markdown: Type.String() }),
    async execute(_id, p) {
      const slug = slugOf(p.slug);
      if (!slug) return said("The slug needs letters or digits.");
      const dir = profileDir(cwd);
      await mkdir(dir, { recursive: true });
      const path = join(dir, `${slug}.md`);
      // Notes, not a book: it is read back into the model whole.
      await writeFile(path, p.markdown.slice(0, 20_000));
      return said(`Saved ${path}`);
    },
  });

  const readProfile = defineTool({
    name: "read_artist_profile",
    label: "Reading notes on the artist",
    description:
      "Read an artist profile saved in this chat (a riffed chat has its source's).",
    parameters: Type.Object({ slug: Type.String() }),
    async execute(_id, p) {
      const dir = profileDir(cwd);
      const text = await readFile(
        join(dir, `${slugOf(p.slug)}.md`),
        "utf8",
      ).catch(() => null);
      if (text !== null) return said(text);
      const have = (await readdir(dir).catch(() => [])).map((f) =>
        f.replace(/\.md$/, ""),
      );
      return said(
        `No profile "${p.slug}". Saved: ${have.join(", ") || "none"}.`,
      );
    },
  });

  return [listSounds, readSkill, saveProfile, readProfile];
}
