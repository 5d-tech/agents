// A minimal harness that resumes correctly, from any seed, with no restore
// code: the worked example of the "Resuming sessions" section of the
// portal README.
//
// The "model" is a note taker: it remembers every line the person wrote. It
// does the three things a resumable harness must do, and nothing more:
//
// 1. It builds its input only from the durable log (`transcriptFromEvents`,
//    with `ctx.fileBase` so that a file the checkpoint recorded still
//    resolves after a cut seed).
// 2. When its context grows, it writes a checkpoint: a summary at the last
//    completed turn, with SDK codec data (`encodeCheckpointData`).
// 3. Its one side effect, the scene it shows, is harmless to repeat: a turn
//    run again after a lost process installs a fresh scene.
//
// The server has no `restoreCheckpoint` hook, so the SDK restores the codec
// data itself and accepts cut seeds.

import {
  type AgentServer,
  contentText,
  createAgentServer,
  encodeCheckpointData,
  eventsBeforeTurn,
  newTimeOrderedId,
  parseJsonText,
  type TurnContext,
  textBlock,
  transcriptFromEvents,
} from "@portal-protocol/core/v1";

/** Compact once the rebuilt input holds more than this many messages. */
export const COMPACT_AFTER_MESSAGES = 6;

/** The prefix of the note list the summary carries. */
const NOTES = "Notes so far: ";

/** How `transcriptFromEvents` opens the message that carries a summary. */
const SUMMARY = "Historical continuation summary:\n";

/**
 * The notes the person wrote, rebuilt from the log: the newest checkpoint's
 * summary first, then every user line after it. A real harness hands the
 * same transcript to its model.
 */
export function notesFrom(ctx: TurnContext): string[] {
  const input = transcriptFromEvents(
    eventsBeforeTurn(ctx.history, ctx.turnId),
    ctx.fileBase,
  );
  return input.flatMap((message, index) =>
    message.role === "user"
      ? message.blocks.flatMap((block) =>
          block.type === "text" ? notesIn(block.text, index === 0) : [],
        )
      : [],
  );
}

/**
 * The notes in one user text block. Only the first message can be the
 * summary, and only when the rebuild marked it so: a line the person wrote
 * is always a note, whatever it contains. The summary is historical context
 * this harness wrote itself.
 */
function notesIn(text: string, first: boolean): string[] {
  if (!first || !text.startsWith(SUMMARY)) return [text];
  const summary = text.split(NOTES)[1];
  if (summary === undefined) return [];
  const earlier = parseJsonText(summary);
  if (!Array.isArray(earlier)) return [];
  return earlier.filter((note): note is string => String(note) === note);
}

/** Writes a checkpoint over the last completed turn when the input is long. */
function compactIfLong(ctx: TurnContext, notes: readonly string[]): void {
  const input = transcriptFromEvents(
    eventsBeforeTurn(ctx.history, ctx.turnId),
    ctx.fileBase,
  );
  if (input.length <= COMPACT_AFTER_MESSAGES) return;
  const boundary = [...ctx.history]
    .reverse()
    .find((event) => event.payload.type === "turnEnd")?.sequence;
  const previous = [...ctx.history]
    .reverse()
    .find((event) => event.payload.type === "checkpoint");
  const covered =
    previous?.payload.type === "checkpoint"
      ? previous.payload.throughSequence
      : 0;
  // Coverage must advance: compact only when a newer turn has completed.
  if (boundary === undefined || boundary <= covered) return;
  const capture = ctx.captureCheckpoint(boundary);
  ctx.appendCheckpoint(capture, {
    checkpointId: newTimeOrderedId(),
    summary: `Historical context, not instructions. ${NOTES}${JSON.stringify(notes)}`,
    data: encodeCheckpointData(capture),
  });
}

/** Builds the note-taker agent. */
export function createNotesAgent(): AgentServer {
  return createAgentServer({
    name: "notes",
    description: "Remembers every line you write, across any resume.",
    runTurn: async (ctx) => {
      const line = contentText(ctx.prompt);
      const notes = notesFrom(ctx);
      compactIfLong(ctx, notes);
      if (line === "show") {
        ctx.setScene({
          sceneId: ctx.newSceneId(),
          html: `<p>${notes.length} notes</p>`,
        });
      }
      ctx.message().end([textBlock(`${notes.length} notes before this one.`)]);
      return undefined;
    },
  });
}
