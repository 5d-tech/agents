// Calls to the Agency runtime's own tools (web search, web fetch, memory)
// that wait out the owner's approval. A gated call returns "awaiting
// approval" and nothing runs; the same call, retried, redeems the approval
// once the owner answers, without raising a new card (RuntimeMCP.md,
// "Approvals (MRTR)": one retry in flight, at a slow pace). Waiting here,
// rather than handing a model an empty result, means it sends no other
// gated call meanwhile: one card at a time.

import {
  createRuntimeTools,
  type RuntimeAccess,
  type RuntimeToolOutcome,
} from "@5d-tech/agent-core";
import type { JsonObject } from "@portal-protocol/core/v1";

/** How often a call waiting on the owner's approval asks again. */
const APPROVAL_POLL_MS = 1_500;

/** One runtime tool call, approval waits included. */
export type RuntimeCall = (
  name: string,
  args: JsonObject,
  signal: AbortSignal,
) => Promise<RuntimeToolOutcome>;

/** A caller for the runtime's tools, or undefined off-platform (no runtime). */
export function runtimeCaller(
  access: RuntimeAccess | undefined,
): RuntimeCall | undefined {
  if (!access) return undefined;
  const tools = createRuntimeTools(access);
  return async (name, args, signal) => {
    let out = await tools.callTool(name, args, signal);
    while (out.awaitingApproval && !signal.aborted) {
      await Bun.sleep(APPROVAL_POLL_MS);
      out = await tools.callTool(name, args, signal);
    }
    return out;
  };
}
