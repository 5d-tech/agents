// Angie as an @5d-tech/agent-core assembly (`createAxeAgent`): her prompt files, the
// scene tools, and every module of `@5d-tech/agent-core/pi`. Each module that
// needs the agrt runtime turns itself off outside a sandbox.

import {
  type AxeModule,
  budgets,
  compaction,
  context,
  createAxeAgent,
  files,
  interaction,
  modelFacts,
  models,
  type PiRuntime,
  redaction,
  runtimeTools,
  streamRetry,
  triggers,
  webFetch,
} from "@5d-tech/agent-core/pi";
import type {
  PiAgentServer,
  PiAgentServerOptions,
} from "@portal-protocol/core/pi";

export type AngieOptions = {
  runtime: PiRuntime;
  /** The token every Portal route but the card requires, when set. */
  bearerToken?: string;
  /** SOUL.md then SYSTEM.md (`promptFiles`), after Pi's own prompt. */
  systemPrompt: string;
  /** What the model answers to open a new session (OPENING.md). */
  openingPrompt?: string;
  /** Working directory for Pi's tools. */
  cwd: string;
  /** Pi's private config directory; keeps the host's ~/.pi out of the agent. */
  agentDir: string;
  /** Skill folders shipped with the bundle (the scenes skill). */
  skillPaths?: readonly string[];
  /** Session files: the store the server publishes through. */
  files?: PiAgentServerOptions["files"];
  /** The session's files folder (`$FILES_ROOT`). */
  filesRoot?: string;
  /** Where a session file is on local disk, once present. */
  localFile?: PiAgentServerOptions["localFile"];
  /** The process environment the modules read. Default: `process.env`. */
  env?: Record<string, string | undefined>;
};

/** What a scheduled turn (her check-in, her own follow-ups) tells her, in
 * place of the SDK's default. On Agency a question asked with `ask_user` in
 * a scheduled turn holds every later scheduled turn until it is answered,
 * so she asks in her text instead. */
export const ANGIE_SCHEDULED_TURN =
  "This is a scheduled background turn, not a message from the person. When it ends with a message, they are notified, so lead with the point. Do not call ask_user in this turn: put any question in your text. Call skip_turn only when there is nothing new for them, and never in the daily check-in. Do not repeat a question or a side effect that is done already.";

/** Angie's modules, in order. */
export function angieModules(
  env: Record<string, string | undefined> = process.env,
): AxeModule[] {
  return [
    modelFacts(),
    runtimeTools(),
    streamRetry(),
    interaction(),
    triggers({ scheduled: ANGIE_SCHEDULED_TURN }),
    context({ memory: true, userSummary: true, env }),
    models({ env }),
    files({ env }),
    redaction({ env }),
    webFetch(),
    budgets(),
    compaction(),
  ];
}

/** Angie's Portal server. */
export function createAngieServer(options: AngieOptions): PiAgentServer {
  return createAxeAgent({
    name: "angie",
    description:
      "A general assistant that remembers you, works in a sandbox, and says what it actually did.",
    runtime: options.runtime,
    bearerToken: options.bearerToken,
    systemPrompt: options.systemPrompt,
    openingPrompt: options.openingPrompt,
    cwd: options.cwd,
    agentDir: options.agentDir,
    skillPaths: options.skillPaths,
    files: options.files,
    filesRoot: options.filesRoot,
    localFile: options.localFile,
    modules: angieModules(options.env),
  });
}
