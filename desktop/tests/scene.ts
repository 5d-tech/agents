// Drives the desktop as its scene would, over the scene kit's wire
// (`@5d-tech/agent-core`, src/scene/wire.ts): calls, the slots the desktop
// shows, and the requests the agent makes of the scene.

import { isRecord, readString } from "@5d-tech/agent-core";
import type {
  AgentSession,
  JsonObject,
  JsonValue,
} from "@portal-protocol/core/v1";

/** Returns this session's latest scene installation identity. */
export function sceneId(session: AgentSession): string {
  const event = [...session.log]
    .reverse()
    .find(({ payload }) => payload.type === "setScene");
  if (event?.payload.type !== "setScene")
    throw new Error("No desktop scene installed");
  return event.payload.sceneId;
}

/** The data of every `custom` event of this name, in order. */
function customs(session: AgentSession, name: string): JsonObject[] {
  return session.log.flatMap(({ payload }) =>
    payload.type === "custom" && payload.name === name && isRecord(payload.data)
      ? [payload.data]
      : [],
  );
}

/** A call's reply: its value, or the error the agent gave. */
export type Reply = { ok: boolean; value: JsonValue; error?: string };

/** Makes one call as the scene does, and waits for its reply. */
export async function call(
  session: AgentSession,
  name: string,
  args: JsonValue,
): Promise<Reply> {
  const id = crypto.randomUUID();
  await session.connect();
  await session.custom(sceneId(session), name, { id, args });
  const deadline = Date.now() + 4000;
  for (;;) {
    const reply = customs(session, "kit.reply").find((data) => data.id === id);
    if (reply) {
      const result: Reply = {
        ok: reply.ok === true,
        value: reply.value ?? null,
      };
      const error = readString(reply.error);
      if (error !== undefined) result.error = error;
      return result;
    }
    if (Date.now() > deadline) throw new Error(`no reply to ${name}`);
    await Bun.sleep(5);
  }
}

/** Every value the agent set for the slots of one kind, in order:
 * `app` (installed versions), `removed` (`{ id }` of an app taken off),
 * `data`, `job`, `trash` (`{ apps }`), `operation` and `desktop`. */
export function view(session: AgentSession, kind: string): JsonObject[] {
  return customs(session, "kit.slot").flatMap((data) => {
    const slot = readString(data.slot) ?? "";
    const value = data.value ?? null;
    const [prefix, id] = slot.includes(":")
      ? [slot.slice(0, slot.indexOf(":")), slot.slice(slot.indexOf(":") + 1)]
      : [slot, undefined];
    if (kind === "removed")
      return prefix === "app" && value === null && id ? [{ id }] : [];
    if (prefix !== kind) return [];
    if (kind === "trash") return [{ apps: value }];
    if (!isRecord(value)) return [];
    return id === undefined ? [value] : [{ ...value, id }];
  });
}

/** The agent's requests of this name, each with its `token` to answer. */
export function requests(session: AgentSession, name: string): JsonObject[] {
  return customs(session, "kit.request").flatMap((data) =>
    data.name === name && isRecord(data.data)
      ? [{ ...data.data, token: data.id ?? null }]
      : [],
  );
}

/** Tells the agent the scene is mounted and live. */
export async function ready(session: AgentSession): Promise<void> {
  const reply = await call(session, "kit.ready", null);
  if (!reply.ok) throw new Error(`kit.ready was refused: ${reply.error}`);
}

/** Answers one of the agent's requests. */
export async function respond(
  session: AgentSession,
  token: JsonValue | undefined,
  value: JsonValue,
): Promise<void> {
  const reply = await call(session, "kit.respond", {
    id: token ?? null,
    ok: true,
    value,
  });
  if (!reply.ok) throw new Error(`kit.respond was refused: ${reply.error}`);
}
