// The model's side of the onboarding: a plain Pi session that answers what
// the person types, with Welcome's prompt, two read-only tools over the
// public docs (docs-tools.ts), for questions about Agency, and the onboarding's
// own tools (`play`, play/). None of the runtime's tools: an onboarding
// model with Agency's payments, shared memory and services looked for things
// it had never made and asked the person to approve spending. The parts drive the
// arc in code; this only covers typing, and a part in Agency's own chat
// (part 1) takes what's typed before the model sees it (`takePrompt`). Parts
// that need the model for a line call it themselves (server.ts `oneLine`).

import { brokerStreamRetry, type PiRuntime } from "@5d-tech/agent-core/pi";
import {
  type AgentSession,
  createAgentSession,
  DefaultResourceLoader,
  type ExtensionAPI,
  SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { PiSessionRequest } from "@portal-protocol/core/pi";
import { docsTools } from "./docs-tools.ts";

export type ChatSessionOptions = {
  runtime: PiRuntime;
  systemPrompt: string;
  cwd: string;
  /** Pi's private config folder, so the host's ~/.pi stays out. */
  agentDir: string;
  /** The packed docs (the bundle's dist/docs/), for docs_index and
   * docs_read; none when absent. */
  docsDir?: string;
  /** The onboarding's own tools, beside the docs'. */
  tools?: ToolDefinition[];
  /** What the person typed, before the model sees it: true if the
   * onboarding took it (a part in Agency's own chat), and the model is
   * skipped. */
  takePrompt?: (text: string) => Promise<boolean>;
};

export async function createChatSession(
  options: ChatSessionOptions,
  request: PiSessionRequest,
): Promise<AgentSession> {
  const { runtime, cwd, agentDir } = options;
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir,
    systemPrompt: options.systemPrompt,
    noSkills: true,
    noExtensions: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
    extensionFactories: [
      { name: "broker-stream-retry", factory: brokerStreamRetry() },
      ...(options.takePrompt
        ? [
            {
              name: "onboarding-prompts",
              factory: takePrompts(options.takePrompt),
            },
          ]
        : []),
    ],
  });
  await resourceLoader.reload();
  const { session } = await createAgentSession({
    cwd,
    agentDir,
    model: runtime.model,
    thinkingLevel: "off",
    modelRuntime: runtime.modelRuntime,
    resourceLoader,
    sessionManager: request.sessionManager,
    noTools: "builtin",
    customTools: [
      ...(options.docsDir ? await docsTools(options.docsDir) : []),
      ...(options.tools ?? []),
    ],
    settingsManager: SettingsManager.inMemory(),
  });
  await session.bindExtensions({});
  return session;
}

/** A Pi extension that offers each typed prompt to the onboarding first
 * (Pi's `input` hook): one it takes never reaches the model. */
function takePrompts(
  take: (text: string) => Promise<boolean>,
): (pi: ExtensionAPI) => void {
  return (pi) => {
    pi.on("input", async (event) => {
      if (event.streamingBehavior) return { action: "continue" }; // a steer mid-turn
      return (await take(event.text))
        ? { action: "handled" }
        : { action: "continue" };
    });
  };
}
