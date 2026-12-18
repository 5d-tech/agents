// Makes runtime services available through the shell, with immutable evidence and Portal approvals.
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  approvalBlockBody,
  isRecord,
  type RuntimeToolOutcome,
  type RuntimeTools,
  readString,
} from "@5d-tech/agent-core";
import type { JsonObject, TurnOutputContext } from "@portal-protocol/core/v1";

export interface RuntimeBridgeOptions {
  tools: RuntimeTools | undefined;
  workspace: string;
  signal: AbortSignal;
}

/** Saves each result under a fresh name so a failed fetch cannot reuse an earlier body. */
async function evidence(
  workspace: string,
  tool: string,
  args: JsonObject,
  outcome: RuntimeToolOutcome,
) {
  const directory = join(workspace, "evidence", randomUUID());
  await mkdir(directory, { recursive: true });
  const bodyPath = join(directory, "body.txt");
  await writeFile(bodyPath, outcome.text, { flag: "wx" });
  const attachments: { path: string; mimeType: string }[] = [];
  for (const part of [...(outcome.images ?? []), ...(outcome.audio ?? [])]) {
    const path = join(directory, `attachment-${attachments.length}`);
    await writeFile(path, Buffer.from(part.data, "base64"), { flag: "wx" });
    attachments.push({ path, mimeType: part.mimeType });
  }
  for (const part of outcome.blobs ?? []) {
    const path = join(directory, `attachment-${attachments.length}`);
    await writeFile(path, Buffer.from(part.blob, "base64"), { flag: "wx" });
    attachments.push({ path, mimeType: part.mimeType });
  }
  const record = {
    tool,
    arguments: args,
    recordedAt: new Date().toISOString(),
    status: outcome.isError ? "error" : "ok",
    bodyPath,
    attachments,
    structured: outcome.structured ?? null,
  };
  const recordPath = join(directory, "record.json");
  await writeFile(recordPath, JSON.stringify(record, null, 2), { flag: "wx" });
  return { ...record, recordPath, text: outcome.text };
}

/** Handles discovery or one runtime call, keeping permission decisions at the runtime. */
export async function runtimeRequest(
  ctx: TurnOutputContext,
  body: JsonObject,
  options: RuntimeBridgeOptions,
): Promise<Response> {
  const { tools, signal } = options;
  if (!tools)
    return Response.json(
      { error: "No runtime is connected to this run" },
      { status: 503 },
    );
  signal.throwIfAborted();
  const catalog = await tools.listTools(signal);
  const name = readString(body.name);
  if (body.action === "runtime-list") {
    if (!name)
      return Response.json(
        catalog.map((tool) => ({
          name: tool.name,
          description: tool.description,
          gated: tool.gated,
        })),
      );
    const tool = catalog.find((item) => item.name === name);
    return tool
      ? Response.json(tool)
      : Response.json({ error: "Tool is not available" }, { status: 404 });
  }
  if (
    !name ||
    !catalog.some((tool) => tool.name === name) ||
    !isRecord(body.arguments)
  )
    return Response.json(
      {
        error:
          "Expected an available tool name and JSON object arguments; use portal-runtime list",
      },
      { status: 400 },
    );
  const args = body.arguments;
  const call = ctx.toolCall(name, args, `Runtime: ${name}`);
  call.inProgress();
  let blockId: string | undefined;
  try {
    let outcome = await tools.callTool(name, args, signal);
    if (outcome.awaitingApproval) {
      if (!outcome.requestState)
        throw new Error("Runtime approval has no request state");
      blockId = randomUUID();
      call.block(
        blockId,
        "approval",
        approvalBlockBody(outcome.requestState, outcome.card),
      );
      const state = outcome.requestState;
      while (outcome.awaitingApproval) {
        await ctx.waitForRecheck(blockId, 5000);
        signal.throwIfAborted();
        outcome = await tools.redeem(name, args, state, signal);
      }
    }
    const result = await evidence(options.workspace, name, args, outcome);
    signal.throwIfAborted();
    const output = {
      status: result.status,
      recordPath: result.recordPath,
      bodyPath: result.bodyPath,
    };
    if (blockId)
      ctx.unblock(blockId, outcome.isError ? "failed" : "completed", {
        output,
      });
    else if (outcome.isError) call.fail(output);
    else call.complete(output);
    return Response.json(result);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Runtime request failed";
    if (!ctx.signal.aborted) {
      if (blockId)
        ctx.unblock(blockId, signal.aborted ? "cancelled" : "failed", {
          output: { error: message },
        });
      else call.fail({ error: message });
    }
    if (signal.aborted) throw error;
    const result = await evidence(options.workspace, name, args, {
      text: message,
      isError: true,
      awaitingApproval: false,
    });
    return Response.json(result);
  }
}
