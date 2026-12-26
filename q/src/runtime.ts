// Agency SDK boundary. The host owns authorization, approval policy, and approved argument integrity.
import type { JsonObject } from "@portal-protocol/core/v1";
import {
  approvalBlockBody,
  type RuntimeToolOutcome,
  type RuntimeTools,
} from "../vendor/axe-kit/runtime-tools.ts";
import { type Limits, limits } from "./config.ts";
import { resolveToolName, tsSignature, validateArgs } from "./tool-schema.ts";

export interface ApprovalObserver {
  dispatched?(): void;
  waiting(id: string, payload: JsonObject): void;
  settled(
    id: string,
    status: "completed" | "failed" | "cancelled" | "unknown",
    result?: RuntimeToolOutcome,
  ): void;
}

/** Abortable poll delay; cancellation never sends another redemption request. */
export function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    signal.addEventListener("abort", abort, { once: true });
  });
}

/** Start exactly once, then redeem only the state returned by Agency using immutable argument bytes. */
export async function callRuntime(
  runtime: RuntimeTools,
  name: string,
  input: JsonObject,
  signal: AbortSignal,
  observer?: ApprovalObserver,
  cfg: Limits = limits,
): Promise<RuntimeToolOutcome> {
  signal.throwIfAborted();
  const args = JSON.stringify(input);
  const catalog = await runtime.listTools(signal);
  let tool = catalog.find((tool) => tool.name === name);
  if (!tool) {
    // A proxy path such as "github.list_issues" resolves to one attached tool; the exact name always wins.
    const resolved = resolveToolName(name, catalog);
    if (resolved.kind === "ambiguous")
      throw new Error(
        `Tool name ${name} matches several attached tools: ${resolved.candidates.join(", ")}. Call the exact name. No provider call was made.`,
      );
    if (resolved.kind === "unknown") {
      const hint = resolved.suggestions.length
        ? ` Did you mean ${resolved.suggestions.join(", ")}?`
        : " Use search_tools to find the exact name.";
      throw new Error(`Tool is not currently attached: ${name}.${hint}`);
    }
    tool = catalog.find((t) => t.name === resolved.name);
    if (!tool) throw new Error(`Tool is not currently attached: ${name}`);
    name = tool.name;
  }
  // Pre-dispatch check against the tool's own inputSchema: only clear violations are rejected, before any provider call.
  const problems = validateArgs(tool.inputSchema, input);
  if (problems.length)
    throw new Error(
      `Invalid arguments for ${name}: ${problems
        .slice(0, 5)
        .map((p) => p.message)
        .join(
          "; ",
        )}${problems.length > 5 ? `; and ${problems.length - 5} more` : ""}. ` +
        `Signature: ${tsSignature(name, tool.inputSchema)}. No provider call was made; fix the arguments and call again.`,
    );
  let outcome: RuntimeToolOutcome = {
    text: "",
    isError: true,
    awaitingApproval: false,
  };
  const blocks = new Set<string>();
  try {
    signal.throwIfAborted();
    observer?.dispatched?.();
    outcome = await runtime.callTool(name, JSON.parse(args), signal);
    const deadline = Date.now() + cfg.approvalMs;
    while (outcome.awaitingApproval) {
      const state = outcome.requestState;
      if (!state)
        throw new Error(
          "Agency returned approval without redemption state; no retry was sent",
        );
      if (!blocks.has(state)) {
        observer?.waiting(state, approvalBlockBody(state, outcome.card));
        blocks.add(state);
      }
      if (Date.now() >= deadline)
        throw new Error(
          "Approval wait expired; this execution will not redeem later. Reconcile before retrying writes.",
        );
      await pause(
        Math.min(cfg.approvalPollMs, Math.max(1, deadline - Date.now())),
        signal,
      );
      signal.throwIfAborted();
      if (Date.now() >= deadline)
        throw new Error("Approval wait expired before redemption");
      outcome = await runtime.redeem(name, JSON.parse(args), state, signal);
    }
    return outcome;
  } catch (error) {
    // A network fault is ambiguous; never issue another initial call or replay a write.
    throw new Error(
      `${error instanceof Error ? error.message : "Runtime request failed"}. No automatic retry was made; reconcile any possible write.`,
      { cause: error },
    );
  } finally {
    for (const id of blocks)
      observer?.settled(
        id,
        signal.aborted
          ? "cancelled"
          : outcome.awaitingApproval
            ? "unknown"
            : outcome.isError
              ? "failed"
              : "completed",
        outcome.awaitingApproval ? undefined : outcome,
      );
  }
}

/** Search a fresh catalog; return complete schemas or an explicit size error, never malformed partial JSON. */
export async function searchTools(
  runtime: RuntimeTools,
  query: string,
  signal: AbortSignal,
  maxBytes = limits.resultBytes,
  detail?: "signature" | "schema",
  /** Most matches to return (default 8, at most 50). Ranking is unchanged. */
  limit = 8,
): Promise<string> {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const catalog = await runtime.listTools(signal);
  const exact = catalog.find((tool) => tool.name === query.trim());
  if (exact && Buffer.byteLength(JSON.stringify(exact)) <= 1024 * 1024)
    return JSON.stringify({
      tools: [
        { ...exact, signature: tsSignature(exact.name, exact.inputSchema) },
      ],
      omitted: 0,
      hint: "Complete schema and TypeScript signature. Call through tools.call inside execute_code, or tools.<name>(args); Agency approvals apply.",
    });
  // Keyword searches list compact TypeScript signatures instead of full JSON schemas (exact-name lookup above returns the full schema).
  const compact = detail !== "schema";
  const view = (tool: (typeof catalog)[number]) => {
    if (!compact)
      return { ...tool, signature: tsSignature(tool.name, tool.inputSchema) };
    const { inputSchema, ...rest } = tool;
    return { ...rest, signature: tsSignature(tool.name, inputSchema) };
  };
  const ranked = catalog
    .map((tool) => ({
      tool,
      score: terms.reduce(
        (score, term) =>
          score +
          (tool.name.toLowerCase().includes(term)
            ? 3
            : tool.connector?.toLowerCase().includes(term)
              ? 2
              : tool.description.toLowerCase().includes(term)
                ? 1
                : JSON.stringify(tool.inputSchema).toLowerCase().includes(term)
                  ? 1
                  : 0),
        0,
      ),
    }))
    .filter((item) => !terms.length || item.score > 0)
    .sort(
      (a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name),
    );
  const selected: typeof catalog = [];
  let omitted = 0;
  for (const { tool } of ranked) {
    if (
      selected.length >= limit ||
      Buffer.byteLength(JSON.stringify([...selected, tool].map(view))) >
        maxBytes - 1024
    ) {
      omitted++;
      continue;
    }
    selected.push(tool);
  }
  return JSON.stringify({
    tools: selected.map(view),
    omitted,
    hint: omitted
      ? "Narrow the query to an exact tool name for its schema. Oversized schemas cannot be included at this limit."
      : compact
        ? "Signatures are TypeScript: name(args: { required; optional?: type }). Query an exact tool name for its full JSON schema. Call through await tools.call(name, args) or await tools.<name>(args) inside execute_code."
        : "Call through await tools.call(name, arguments) inside execute_code.",
  });
}
