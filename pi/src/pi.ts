// The Pi coding harness proxied over Portal on the agrt runtime: Pi's
// built-in coding tools (read, bash, edit, write) and default system prompt,
// using the axe model broker for tokens and exposing the runtime's tools.
// Every module that needs the runtime turns itself off outside a sandbox.

import {
  type AxeModule,
  codemode,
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
} from "@5d-tech/agent-core/pi";
import type {
  PiAgentServer,
  PiAgentServerOptions,
} from "@portal-protocol/core/pi";

export type PiProxyOptions = {
  runtime: PiRuntime;
  /** The token every Portal route but the card requires, when set. */
  bearerToken?: string;
  /** Working directory for Pi's coding tools. */
  cwd: string;
  /** Pi's private config directory; keeps the host's ~/.pi out of the agent. */
  agentDir: string;
  /** Session files: the store the server publishes through. */
  files?: PiAgentServerOptions["files"];
  /** The session's files folder ($FILES_ROOT). */
  filesRoot?: string;
  /** Where a session file is on local disk, once present. */
  localFile?: PiAgentServerOptions["localFile"];
  /** The process environment the modules read. Default: process.env. */
  env?: Record<string, string | undefined>;
};

/** The runtime modules wired into the Pi coding harness, in order. */
export function piModules(
  env: Record<string, string | undefined> = process.env,
): AxeModule[] {
  return [
    modelFacts(),
    runtimeTools(),
    codemode(),
    streamRetry(),
    interaction(),
    triggers(),
    context({ memory: true, env }),
    models({ env }),
    files({ env }),
    redaction({ env }),
    compaction(),
  ];
}

/** Creates the Portal server wrapping the Pi coding harness. */
export function createPiProxyServer(options: PiProxyOptions): PiAgentServer {
  return createAxeAgent({
    name: "pi",
    description:
      "The Pi coding harness proxied over Portal, using the axe runtime for tokens and tools.",
    runtime: options.runtime,
    bearerToken: options.bearerToken,
    cwd: options.cwd,
    agentDir: options.agentDir,
    scenes: false,
    files: options.files,
    filesRoot: options.filesRoot,
    localFile: options.localFile,
    modules: piModules(options.env),
  });
}
