import {
  type AgentEvent,
  idTimestampMs,
  type JsonValue,
  newSceneId,
  type SceneDefinition,
} from "@portal-protocol/core/v1";
import script from "../scene/terminal.bundle.js" with { type: "text" };
import { snapshotHistory } from "../scene/terminal.js";
import html from "../scene/terminal.template" with { type: "text" };
import { isString } from "./runtime-value.ts";
// Reuse the current terminal build; replace older immutable scenes after a bundle update.
import { themePatch } from "./theme.ts";
// A function replacer: a string replacement would rewrite "$$", "$&" and similar sequences inside the bundle.
export const terminalHtml = html.replace("/* TERMINAL_SCRIPT */", () => script);
/** With session files (the server's `FILES_ROOT`), Q's page reads the forks' folders: a fork's page in the test window loads what the fork made from there. */
export const sceneFileAccess = (): string[] | undefined =>
  process.env.FILES_ROOT ? ["forks/"] : undefined;
const sameAccess = (
  a: readonly string[] | undefined,
  b: string[] | undefined,
) =>
  JSON.stringify(Array.isArray(a) && a.length ? a : null) ===
  JSON.stringify(b ?? null);
/**
 * Agency's newest history page reaches back at most 5,000 events for the current scene installation;
 * a page installed further back is not shown until the agent installs one again (a hosted chat: installed at event 3 of 6,059, no scene).
 * Q reinstalls its page, with the transcript rebuilt from history, once it is this many events behind the newest one.
 */
export const SCENE_AGE_LIMIT = 4000;
/** What installing Q's page needs: a turn's context, or the same calls on the Portal server outside a turn (`terminalOutput`). */
export interface SceneOutput {
  history: readonly AgentEvent[];
  newSceneId(): string;
  setScene(scene: SceneDefinition): void;
  custom(sceneId: string, name: string, data: JsonValue): void;
}
/** Outside a turn: the server's own scene calls for one session, with scene IDs above every ID its history already holds (the session's ID floor is at or below them). */
export function terminalOutput(
  server: {
    setScene(sessionId: string, scene: SceneDefinition): void;
    custom(
      sessionId: string,
      sceneId: string,
      name: string,
      data: JsonValue,
    ): void;
  },
  sessionId: string,
  history: readonly AgentEvent[],
): SceneOutput {
  let floor = 0;
  for (const e of history)
    for (const id of [
      e.payload.type === "setScene" || e.payload.type === "custom"
        ? e.payload.sceneId
        : undefined,
      "turnId" in e.payload ? e.payload.turnId : undefined,
    ]) {
      const ms = isString(id) ? idTimestampMs(id) : undefined;
      if (ms !== undefined && ms > floor) floor = ms;
    }
  return {
    history,
    newSceneId: () => newSceneId(floor),
    setScene: (scene) => server.setScene(sessionId, scene),
    custom: (sceneId, name, data) =>
      server.custom(sessionId, sceneId, name, data),
  };
}
/** Portal's `onSessionLoaded` (a restart reloaded the chat): Q's page, if the chat has one, is installed again when it drifted out of Agency's reach. */
export function reinstallOnLoad(
  server: Parameters<typeof terminalOutput>[0],
  sessionId: string,
  history: readonly AgentEvent[],
  opts: { liveWindow?: boolean } = {},
): string | undefined {
  if (!history.some((e) => e.payload.type === "setScene")) return undefined;
  return ensureTerminal(terminalOutput(server, sessionId, history), opts);
}
/** `liveWindow`: a live test window is open. Its window is not in the rebuilt transcript and its relay is bound to the current page, so an age
 * reinstall waits for the first turn after it closes (a changed page still installs). */
export function ensureTerminal(
  ctx: SceneOutput,
  opts: { liveWindow?: boolean } = {},
): string | undefined {
  const access = sceneFileAccess();
  const last = ctx.history.findLast(
    (e) => e.payload.type === "setScene" || e.payload.type === "removeScene",
  );

  // A user's removal/decline is respected for the rest of this session.
  if (
    last?.payload.type === "removeScene" ||
    ctx.history.some(
      (e) =>
        e.payload.type === "echoCommand" &&
        e.payload.command.type === "sceneRejected",
    )
  )
    return;
  if (
    last?.payload.type === "setScene" &&
    last.payload.html === terminalHtml &&
    sameAccess(last.payload.fileAccess, access)
  ) {
    const newest = ctx.history.at(-1)?.sequence ?? ctx.history.length - 1,
      installed = last.sequence ?? ctx.history.indexOf(last);
    if (opts.liveWindow || newest - installed < SCENE_AGE_LIMIT)
      return last.payload.sceneId;
  }
  // Carry the latest valid chat preference to the new scene ID. Old custom events
  // target the old installation and may not be delivered to the replacement.
  let theme: ReturnType<typeof themePatch> | undefined;
  for (const event of ctx.history)
    if (event.payload.type === "custom" && event.payload.name === "q.theme") {
      try {
        theme = themePatch(event.payload.data);
      } catch {}
    }
  const snapshot = snapshotHistory(ctx.history);
  if (snapshot.length > 4096 * 16384)
    throw new Error("Scene history exceeds the display bootstrap limit");
  const sceneId = ctx.newSceneId();
  const scene: SceneDefinition = {
    sceneId,
    title: "Q terminal",
    html: terminalHtml,
  };
  if (access) scene.fileAccess = access;
  ctx.setScene(scene);
  for (
    let index = 0, count = Math.ceil(snapshot.length / 16384);
    index < count;
    index++
  )
    ctx.custom(sceneId, "q.bootstrap", {
      index,
      count,
      text: snapshot.slice(index * 16384, (index + 1) * 16384),
    });
  if (theme) ctx.custom(sceneId, "q.theme", theme);
  return sceneId;
}
