// June, the Appointment Prep agent: a Pi agent whose main experience is one
// scene, the single-file app in scene/ (built from app/). SOUL.md and
// SYSTEM.md are June's instructions; OPENING.md is the prompt June answers to
// open each new session (install the scene, send the first state, greet).
//
// The model gets Pi's tools (it writes the summary file with them), the
// runtime's tools (memory), `ask_user`, `decline` and `attach_file`, and the
// scene tools of `@portal-protocol/core/pi` (`show_scene`, `update_scene`,
// `scene_view`, `show_html`). The chalk skill in .agents/skills lets June mark
// the scene's own controls.

import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  context,
  createAxeAgent,
  files,
  interaction,
  modelFacts,
  type PiRuntime,
  promptFiles,
  runtimeTools,
  streamRetry,
} from "@5d-tech/agent-core/pi";

type AgentServer = ReturnType<typeof createAxeAgent>;
type FileOptions = Pick<
  Parameters<typeof createAxeAgent>[0],
  "files" | "filesRoot" | "localFile"
>;

export type AppointmentPreperOptions = FileOptions & {
  runtime: PiRuntime;
  /** The agent folder: prompts, skills, and the scene folder `show_scene`
   * resolves `scene` against. */
  bundleRoot: string;
  /** Pi's own config folder: private, so ~/.pi stays out of the agent. */
  agentDir: string;
  /** The process environment (`STATE_ROOT`, `FILES_ROOT`). */
  env: Record<string, string | undefined>;
  bearerToken?: string;
};

/** The folders under the agent folder that hold its skills. */
const SKILL_FOLDERS = [".agents/skills", "skills"];

export async function createAppointmentPreper(
  options: AppointmentPreperOptions,
): Promise<AgentServer> {
  const { bundleRoot, env } = options;
  const opening = (
    await readFile(join(bundleRoot, "OPENING.md"), "utf8").catch(() => "")
  ).trim();
  return createAxeAgent({
    name: "Appointment-Preper",
    runtime: options.runtime,
    bearerToken: options.bearerToken,
    systemPrompt: await promptFiles(bundleRoot),
    openingPrompt: opening || undefined,
    cwd: bundleRoot,
    agentDir: options.agentDir,
    skillPaths: SKILL_FOLDERS.map((folder) => join(bundleRoot, folder)).filter(
      (folder) => existsSync(folder),
    ),
    files: options.files,
    filesRoot: options.filesRoot,
    localFile: options.localFile,
    modules: [
      modelFacts(),
      runtimeTools(),
      streamRetry(),
      interaction(),
      context({ env }),
      files({ env }),
    ],
  });
}
