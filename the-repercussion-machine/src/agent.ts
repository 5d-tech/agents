// The Repercussion Machine as a Pi agent: the Scholar's prompt and skills
// (src/prompt.ts), served over Portal by `createAxeAgent`. The model gets Pi's tools (the
// library script runs in `bash`), the scene tools of `@portal-protocol/core/pi`
// and the runtime's tools.

import {
  type AxeModule,
  compaction,
  context,
  createAxeAgent,
  files,
  modelFacts,
  type PiRuntime,
  redaction,
  runtimeTools,
  streamRetry,
} from "@5d-tech/agent-core/pi";
import type {
  PiAgentServer,
  PiAgentServerOptions,
} from "@portal-protocol/core/pi";

export type RepercussionMachineOptions = {
  runtime: PiRuntime;
  /** The token every Portal route but the card requires, when set. */
  bearerToken?: string;
  /** SOUL.md and the always-on skills (`scholarPrompt`), after Pi's own
   * prompt. */
  systemPrompt: string;
  /** What the model answers to open a new session (OPENING.md). */
  openingPrompt?: string;
  /** The agent folder: Pi's tools and `show_scene` paths resolve against it,
   * as the skills' paths (`.agents/skills/...`) expect. */
  cwd: string;
  /** Pi's private config directory; keeps the host's ~/.pi out of the agent. */
  agentDir: string;
  /** Session files: the store the server publishes through. */
  files?: PiAgentServerOptions["files"];
  /** The session's files folder (`$FILES_ROOT`). */
  filesRoot?: string;
  /** Where a session file is on local disk, once present. */
  localFile?: PiAgentServerOptions["localFile"];
  /** The process environment the modules read. Default: `process.env`. */
  env?: Record<string, string | undefined>;
};

/** The modules, in order. `files()` pulls `STATE_ROOT` before each turn and
 * syncs it after, so the library's books outlast the sandbox. */
export function repercussionModules(
  env: Record<string, string | undefined> = process.env,
): AxeModule[] {
  return [
    modelFacts(),
    runtimeTools(),
    streamRetry(),
    context({ env }),
    files({ env }),
    redaction({ env }),
    compaction(),
  ];
}

/** The Scholar's Portal server. */
export function createRepercussionMachine(
  options: RepercussionMachineOptions,
): PiAgentServer {
  return createAxeAgent({
    name: "the-repercussion-machine",
    description:
      "Audits worldbuilding changes: if this is true, what else must become true?",
    runtime: options.runtime,
    bearerToken: options.bearerToken,
    systemPrompt: options.systemPrompt,
    openingPrompt: options.openingPrompt,
    cwd: options.cwd,
    agentDir: options.agentDir,
    files: options.files,
    filesRoot: options.filesRoot,
    localFile: options.localFile,
    modules: repercussionModules(options.env),
  });
}
