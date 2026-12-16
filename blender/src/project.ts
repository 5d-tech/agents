// Immutable project versions. Replay the Portal log to find the active branch.
import { isRecord, readString } from "@5d-tech/agent-core";
import {
  contentText,
  fileResource,
  parseFileReference,
  type TurnContext,
  type TurnOutputContext,
} from "@portal-protocol/core/v1";
import type { Preview } from "./blender.ts";
import type { PlanContentPart, PlanMessage } from "./plan.ts";
import { SYSTEM } from "./prompt.ts";

export interface Version {
  id: string;
  label: string;
  index: number;
}

/** Trust only known checkpoint events, never a path supplied by a scene command. */
export function history(ctx: TurnOutputContext) {
  const versions = new Map<string, Version>();
  let active: Version | undefined;
  for (const { payload } of ctx.history) {
    if (payload.type !== "custom" || !isRecord(payload.data)) continue;
    const id = readString(payload.data.id);
    if (!id || !/^[a-f0-9-]{36}$/.test(id)) continue;
    if (payload.name === "checkpoint") {
      const label = readString(payload.data.label) ?? "Edit";
      versions.set(id, { id, label, index: versions.size + 1 });
    }
    if (payload.name === "checkpoint" || payload.name === "active")
      active = versions.get(id) ?? active;
  }
  return { versions, active };
}

/** Read only session-owned bytes. Never substitute a blank project for a missing base. */
export async function required(ctx: TurnOutputContext, path: string) {
  const file = await ctx.readFile(path);
  if (!file)
    throw new Error(
      `Missing ${path}. Restore an earlier version in the studio.`,
    );
  return file.bytes;
}

/** Point to the project's session files without attaching them to a message. */
export function projectFiles(version: Version) {
  return `V${version.index} · Project and Python are in Files under project/ (${version.id}.blend and ${version.id}.py).`;
}

/** Publish the checkpoint before any movie or further inference. Announce only complete versions. */
export async function save(
  ctx: TurnOutputContext,
  scene: string,
  version: Version,
  parent: Version | undefined,
  code: string,
  result: Preview,
) {
  const { id, label, index } = version;
  const signal = ctx.signal;
  signal.throwIfAborted();
  await ctx.publishFile(
    `project/${id}.blend`,
    result.blend,
    "application/octet-stream",
  );
  const header = parent
    ? `# Run on ${parent.id}.blend (version ${parent.index})\n`
    : "# Run on an empty Blender 4.5 scene\n";
  await ctx.publishFile(
    `project/${id}.py`,
    new TextEncoder().encode(header + code),
    "text/plain",
  );
  await ctx.publishFile(
    `project/${id}.json`,
    new TextEncoder().encode(result.inventory),
    "application/json",
  );
  for (const { frame, png } of result.poses) {
    signal.throwIfAborted();
    await ctx.publishFile(`renders/${id}/pose-${frame}.png`, png, "image/png");
  }
  const view = result.viewport;
  if (view) {
    signal.throwIfAborted();
    await ctx.publishFile(
      `renders/${id}/view.glb`,
      view.bytes,
      "model/gltf-binary",
    );
  }
  signal.throwIfAborted();
  ctx.custom(scene, "checkpoint", {
    id,
    index,
    label,
    parent: parent?.id ?? null,
    frames: view?.frames ?? null,
    camera: view?.camera ?? null,
  });
}

/** Inline only supported images, as the broker cannot fetch external URLs. */
export function image(bytes: Uint8Array, mime = "image/png"): PlanContentPart {
  return {
    type: "image_url",
    image_url: {
      url: `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`,
    },
  };
}

/** Use the most recent reference set on follow-ups, including escaped names and pinned versions. */
async function references(ctx: TurnContext, vision: boolean) {
  const prompts = ctx.history.flatMap(({ payload }) => {
    if (payload.type === "echoCommand" && payload.command.type === "prompt")
      return [payload.command.content];
    // Preserve generated references independently of how the host presents files.
    if (payload.type === "fileAdded" && payload.path.startsWith("concepts/")) {
      return [[fileResource(payload.path, { sha256: payload.sha256 })]];
    }
    return [];
  });
  for (const prompt of [ctx.prompt, ...prompts.reverse()]) {
    const parts: PlanContentPart[] = [];
    for (const block of prompt) {
      if (block.type !== "resource") continue;
      const ref = parseFileReference(block.uri);
      if (!ref) continue;
      const info = ctx.fileInfo(ref.path, ref.sha256);
      if (!info && block.mimeType?.startsWith("image/")) {
        if (prompt === ctx.prompt)
          throw new Error(
            "That reference isn't available. Please attach it again.",
          );
        continue;
      }
      if (!info?.mimeType.startsWith("image/")) continue;
      if (!vision)
        throw new Error(
          "The selected model cannot see images. Choose a vision model or describe the subject.",
        );
      if (
        !/^image\/(png|jpeg|webp)$/.test(info.mimeType) ||
        info.size > 4 * 1024 * 1024 ||
        parts.length >= 4
      ) {
        if (prompt !== ctx.prompt) continue;
        throw new Error(
          "Attach up to four PNG, JPEG or WebP images, 4 MiB each.",
        );
      }
      const file = await ctx.readFile(ref.path, info.sha256);
      if (!file)
        throw new Error("I couldn't read the reference. Please reattach it.");
      parts.push(image(file.bytes, info.mimeType));
    }
    if (parts.length) return parts;
  }
  return [];
}

/** Preserve multi-turn instructions, actual object names and current state, not a regenerated plan. */
export async function messagesFor(
  ctx: TurnContext,
  active: Version | undefined,
  vision: boolean,
  concept = false,
): Promise<PlanMessage[]> {
  const messages: PlanMessage[] = [{ role: "system", content: SYSTEM }];
  const prior = ctx.history.flatMap(({ payload, sender }) => {
    if (
      payload.type === "messageEnd" &&
      !payload.content.some((block) => block.type === "resource")
    ) {
      const reply = contentText(payload.content).trim();
      return reply ? [`Assistant: ${reply.slice(0, 1500)}`] : [];
    }
    if (sender?.kind === "agent") return [];
    if (
      payload.type !== "echoCommand" ||
      payload.command.type !== "prompt" ||
      payload.command.turnId === ctx.turnId
    )
      return [];
    const text = contentText(payload.command.content).trim();
    const brief = text.replace(/^\/concept\s+/i, "");
    return brief && !brief.startsWith("/") ? [brief.slice(0, 1500)] : [];
  });
  if (prior.length)
    messages.push({
      role: "user",
      content: `Earlier requests, for context only:\n${prior.slice(-6).join("\n")}`,
    });
  if (active) {
    const inventory = await required(ctx, `project/${active.id}.json`);
    const shown = ctx.history.flatMap(({ payload }) => {
      if (
        payload.type !== "fileAdded" ||
        !payload.path.startsWith(`renders/${active.id}/`)
      )
        return [];
      const frame = /pose-(\d+)\.png$/.exec(payload.path)?.[1];
      return frame ? [Number(frame)] : [];
    });
    const code = await required(ctx, `project/${active.id}.py`);
    messages.push({
      role: "user",
      content: `Loaded V${active.index} (${active.label}). Frames already shown: ${shown.join(", ")}. Inventory: ${new TextDecoder().decode(inventory)}\nLast applied Python (already executed):\n${new TextDecoder().decode(code).slice(-16000)}`,
    });
  }
  const refs =
    concept || (!vision && !ctx.prompt.some((b) => b.type === "resource"))
      ? []
      : await references(ctx, vision);
  const text =
    contentText(ctx.prompt)
      .trim()
      .replace(/^\/concept\s+/i, "") ||
    "Use the attached reference for the earlier request, or model it if no request was specified.";
  messages.push(
    refs.length
      ? { role: "user", content: [{ type: "text", text }, ...refs] }
      : { role: "user", content: text },
  );
  return messages;
}
