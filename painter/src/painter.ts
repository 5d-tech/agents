// The Painter agent: a Pi agent whose one job is pictures. Its loop runs on
// the run's `default` (llm) alias; it reaches the `art` (image) alias through
// @5d-tech/agent-core's `generate_image` tool, which the `models()` module gives when
// `rt://info` names an available image alias. The tool's parameters are the
// alias's request schema from `rt://info`, so the model sees the sizes and
// formats of the pinned model, and each picture is published as a session file.

import {
  type AxeModule,
  createAxeAgent,
  files,
  modelFacts,
  models,
  type PiRuntime,
  streamRetry,
} from "@5d-tech/agent-core/pi";
import type {
  PiAgentServer,
  PiAgentServerOptions,
} from "@portal-protocol/core/pi";

export type PainterOptions = {
  runtime: PiRuntime;
  /** The system prompt (SYSTEM.md). */
  systemPrompt: string;
  /** The token every Portal route but the card requires, when set. */
  bearerToken?: string;
  /** Working directory for Pi. */
  cwd: string;
  /** Pi's private config directory; keeps the host's ~/.pi out of the agent. */
  agentDir: string;
  /** Session files: the store the pictures are published to. */
  files: PiAgentServerOptions["files"];
  /** The session's files folder ($FILES_ROOT), in a sandbox. */
  filesRoot?: string;
  /** Where a session file is on local disk, once present. */
  localFile?: PiAgentServerOptions["localFile"];
  /** The process environment the modules read. Default: process.env. */
  env?: Record<string, string | undefined>;
};

/** The modules, in order: model facts, the broker's retry, the image tool, and the agent folders. */
export function painterModules(
  env: Record<string, string | undefined> = process.env,
): AxeModule[] {
  return [modelFacts(), streamRetry(), models({ env }), files({ env })];
}

/** Creates Painter's Portal server. */
export function createPainter(options: PainterOptions): PiAgentServer {
  return createAxeAgent({
    name: "painter",
    description:
      "Makes pictures from a description, and changes the pictures you upload.",
    runtime: options.runtime,
    bearerToken: options.bearerToken,
    systemPrompt: options.systemPrompt,
    cwd: options.cwd,
    agentDir: options.agentDir,
    // Pictures are shown in the chat as session files; no cards or scenes.
    scenes: false,
    serverTools: [],
    files: options.files,
    filesRoot: options.filesRoot,
    localFile: options.localFile,
    modules: painterModules(options.env),
  });
}
