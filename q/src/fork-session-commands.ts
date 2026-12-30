// Scene commands for a live fork test session, handled as custom turns with no model call: forward to the fork, relay its events to the scene,
// and end when the fork's turn ends. The turns are excluded from model history (fork-session-turns.ts).

import type {
  CustomTurnContext,
  JsonValue,
  TurnContext,
} from "@portal-protocol/core/v1";
import {
  type ForkSessionManager,
  MESSAGE_FILES_MAX,
  SESSION_FILE_PIECE_CHARS,
  SessionError,
  type SessionSink,
} from "./fork-session.ts";
import {
  FORK_SESSION_ADD_BUDGET,
  FORK_SESSION_FILE,
  FORK_SESSION_REMOVE_FILE,
  FORK_SESSION_SCENE_INPUT,
  FORK_SESSION_SEND,
  FORK_SESSION_STOP,
  FORK_SESSION_SYNC,
} from "./fork-session-turns.ts";
import { localRecords, recordLocal } from "./local-records.ts";
import { isNumber, isString } from "./runtime-value.ts";
import { object } from "./wire.ts";

export const MAX_SEND_CHARS = 8000;
export const MAX_INPUT_NAME_CHARS = 120;
export const MAX_INPUT_DATA_BYTES = 48 * 1024;
const MAX_ID_CHARS = 100;

/** The sink for one driving turn: events go to `sceneId`, records into the turn's local records. */
export const turnSink = (
  ctx: Pick<TurnContext, "custom" | "toolCall">,
  sceneId: string | undefined,
): SessionSink => ({
  custom: (name, data) => {
    if (!sceneId) throw new Error("no scene to send to");
    ctx.custom(sceneId, name, data);
  },
  record: (record) =>
    recordLocal(
      ctx,
      record.kind === "forkLog" ? "fork session log" : "fork session",
      record,
    ),
});

/** Run one `q.forkSession.*` command. Throws (refusing the command) on a malformed, oversized or unknown request. The chat is the Portal session: it sees only its own sessions. */
export async function runForkSessionCommand(
  ctx: CustomTurnContext,
  sessions: ForkSessionManager,
) {
  const { name, data, sceneId } = ctx.input;
  if (!object(data)) throw new Error("Fork session request must be an object");
  const sessionId = data.sessionId;
  if (!isString(sessionId) || !sessionId || sessionId.length > MAX_ID_CHARS)
    throw new Error("Fork session request needs a sessionId");
  // The window's own id for this input, echoed back when the input is refused so the window can give a typed message back.
  const inputId =
    isString(data.inputId) &&
    data.inputId &&
    data.inputId.length <= MAX_ID_CHARS
      ? data.inputId
      : undefined;
  let text = "";
  let inputName = "";
  let inputData: JsonValue = null;
  let files: string[] = [];
  let piece: Parameters<ForkSessionManager["addFilePiece"]>[1] | undefined;
  let removePath = "";
  let removeUpload = "";
  let addUsd = 0;
  if (name === FORK_SESSION_SEND) {
    if (
      !isString(data.text) ||
      !data.text.trim() ||
      data.text.length > MAX_SEND_CHARS
    )
      throw new Error(
        `A message needs text of 1 to ${MAX_SEND_CHARS} characters`,
      );
    text = data.text;
    if (data.files !== undefined) {
      if (
        !Array.isArray(data.files) ||
        data.files.length > MESSAGE_FILES_MAX ||
        !data.files.every(
          (f): f is string => isString(f) && f.length > 0 && f.length <= 1024,
        )
      )
        throw new Error(
          `files must name at most ${MESSAGE_FILES_MAX} of this session's files`,
        );
      files = data.files;
    }
  } else if (name === FORK_SESSION_FILE) {
    const { uploadId, index, count, size, b64 } = data;
    const fileName = isString(data.name) ? data.name : "";
    const mimeType =
      isString(data.mimeType) && data.mimeType && data.mimeType.length <= 200
        ? data.mimeType
        : "application/octet-stream";
    if (!isString(uploadId) || !uploadId || uploadId.length > MAX_ID_CHARS)
      throw new Error("A file piece needs an uploadId");
    if (!fileName || fileName.length > 255)
      throw new Error("A file piece needs a name of 1 to 255 characters");
    if (!isNumber(index) || !isNumber(count) || !isNumber(size))
      throw new Error("A file piece needs index, count and size");
    if (
      !isString(b64) ||
      b64.length > SESSION_FILE_PIECE_CHARS ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)
    )
      throw new Error(
        `A file piece is base64 of at most ${SESSION_FILE_PIECE_CHARS} characters`,
      );
    piece = { uploadId, name: fileName, mimeType, size, index, count, b64 };
  } else if (name === FORK_SESSION_REMOVE_FILE) {
    // A stored file by its path, or an upload still in progress by its uploadId (the user removed its chip before it finished).
    if (
      isString(data.uploadId) &&
      data.uploadId &&
      data.uploadId.length <= MAX_ID_CHARS
    )
      removeUpload = data.uploadId;
    else if (!isString(data.path) || !data.path || data.path.length > 1024)
      throw new Error("removeFile needs a path or an uploadId");
    else removePath = data.path;
  } else if (name === FORK_SESSION_SCENE_INPUT) {
    if (
      !isString(data.name) ||
      !data.name ||
      data.name.length > MAX_INPUT_NAME_CHARS
    )
      throw new Error(
        `Scene input needs a name of 1 to ${MAX_INPUT_NAME_CHARS} characters`,
      );
    inputName = data.name;
    inputData = (data.data ?? null) satisfies JsonValue;
    if (
      Buffer.byteLength(JSON.stringify(inputData) ?? "null") >
      MAX_INPUT_DATA_BYTES
    )
      throw new Error(`Scene input data is over ${MAX_INPUT_DATA_BYTES} bytes`);
  } else if (name === FORK_SESSION_ADD_BUDGET) {
    if (!isNumber(data.usd) || !Number.isFinite(data.usd) || data.usd <= 0)
      throw new Error("addBudget needs a positive usd");
    addUsd = data.usd;
  } else if (name !== FORK_SESSION_STOP && name !== FORK_SESSION_SYNC)
    throw new Error("Unknown scene request");

  const chat = ctx.sessionId;
  const sink = turnSink(ctx, sceneId);
  sessions.setSink(sink, chat);
  try {
    // Sessions an earlier Q process left are closed first, and the window is told, so a window that still shows one as ready finds out here.
    await sessions.reconcile(localRecords(ctx.history), chat);
    if (!sessions.find(sessionId, chat))
      throw new Error("Unknown fork test session");
    if (name === FORK_SESSION_SYNC) {
      // setSink above already delivered what was buffered since the last driving turn (a stop or an end of answer that no turn saw); this adds the current status.
      sessions.announce(sessionId, chat);
    } else if (piece) {
      // A file piece starts no fork turn. The window learns the stored file's path from the status that follows the last piece.
      try {
        const out = await sessions.addFilePiece(
          sessionId,
          piece,
          chat,
          ctx.signal,
        );
        if (out.file)
          sessions.announce(sessionId, chat, {
            upload: { uploadId: piece.uploadId, ...out.file },
          });
      } catch (error) {
        if (!(error instanceof SessionError)) throw error;
        sessions.announce(sessionId, chat, {
          upload: {
            uploadId: piece.uploadId,
            failed: error.message.slice(0, 200),
          },
        });
      }
    } else if (name === FORK_SESSION_REMOVE_FILE) {
      if (removeUpload)
        await sessions.cancelUpload(sessionId, removeUpload, chat);
      else await sessions.removeFile(sessionId, removePath, chat);
    } else if (name === FORK_SESSION_ADD_BUDGET) {
      try {
        sessions.addBudget(sessionId, addUsd, chat);
      } catch (error) {
        if (!(error instanceof SessionError)) throw error;
        sessions.announce(sessionId, chat, {
          budgetRefused: error.message.slice(0, 200),
        });
      }
    } else if (name === FORK_SESSION_STOP) {
      await sessions.stop(sessionId, "user", chat);
      sessions.announce(sessionId, chat); // a session recorded by an earlier process has no live status to send
    } else
      try {
        const result =
          name === FORK_SESSION_SEND
            ? await sessions.send(sessionId, text, ctx.signal, chat, {
                from: "user",
                files,
              })
            : await sessions.sceneInput(
                sessionId,
                inputName,
                inputData,
                ctx.signal,
                chat,
                data.gesture === true,
              );
        // The session stopped (budget, idle, crash...) while it was answering: the typed message got no answer, so the window gives it back with the reason.
        if (result.stoppedDuring && name === FORK_SESSION_SEND && inputId) {
          sessions.noteRefused(sessionId, "message", "interrupted", chat);
          sessions.announce(sessionId, chat, {
            refusedInput: { inputId, kind: "send", reason: "interrupted" },
          });
        }
      } catch (error) {
        // A stopped, busy or replaced-page refusal is not an error turn: the scene learns the state from the status event, which names the refused input.
        if (
          !(error instanceof SessionError) ||
          (error.code !== "stopped" &&
            error.code !== "busy" &&
            error.code !== "starting" &&
            error.code !== "replaced")
        )
          throw error;
        sessions.noteRefused(
          sessionId,
          name === FORK_SESSION_SEND ? "message" : "page",
          error.code,
          chat,
        );
        sessions.announce(
          sessionId,
          chat,
          inputId
            ? {
                refusedInput: {
                  inputId,
                  kind: name === FORK_SESSION_SEND ? "send" : "input",
                  reason: error.code,
                },
              }
            : {},
        );
      }
  } finally {
    sessions.clearSink(sink, chat);
  }
  return { usage: { inputTokens: 0, outputTokens: 0 } };
}
