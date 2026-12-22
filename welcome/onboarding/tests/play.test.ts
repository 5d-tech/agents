// Playing again after the welcome (play/play.ts): nothing opens before the
// welcome is over, a turn that opens two closes the first, and the state is
// read back from the log, checked.

import { expect, test } from "bun:test";
import type { AgentEvent, JsonValue } from "@portal-protocol/core/v1";
import type { Outcome, PartIO } from "../part.ts";
import {
  PLAY_EVENT,
  Play,
  type PlayTurn,
  playFrom,
  playNote,
} from "../play/play.ts";

/** A play record in a log. */
const record = (data: JsonValue): AgentEvent => ({
  sequence: 1,
  sessionId: "s",
  createdAt: new Date(0).toISOString(),
  sender: { kind: "agent" },
  payload: { type: "custom", sceneId: "scene", name: PLAY_EVENT, data },
});

/** A turn with nothing in its log, and what it sends and records. */
function turn() {
  const sent: Outcome = [];
  const records: JsonValue[] = [];
  const ctx: PlayTurn = {
    history: [],
    custom: (_scene, name, data) => {
      if (name === PLAY_EVENT) records.push(data);
      return record(data);
    },
  };
  const unused = (): never => {
    throw new Error("not used to open a moment");
  };
  const io: PartIO = {
    get ctx(): never {
      return unused();
    },
    sceneId: "scene",
    installScene: unused,
    letSceneIn: () => {},
    showScene: () => {},
    send: (o: Outcome) => {
      sent.push(...o);
    },
    sleep: async () => {},
    line: async () => undefined,
    ask: async () => undefined,
  };
  const play = (over: boolean) =>
    new Play<PlayTurn>({
      over: () => over,
      handoff: () => ({}),
      sceneOf: () => "scene",
      io: () => io,
    });
  const ops = () =>
    sent.flatMap((s) => ("ops" in s ? s.ops.map((o) => o.op) : []));
  return { ctx, play, sent, records, ops };
}

test("during the welcome, play opens nothing", async () => {
  const t = turn();
  expect(await t.play(false).play(t.ctx, "hockey")).toContain(
    "Nothing was opened",
  );
  expect(t.sent).toEqual([]);
  expect(t.records).toEqual([]);
});

test("after it, play opens a moment and records it; a second in the same turn closes the first", async () => {
  const t = turn();
  const p = t.play(true);
  await p.play(t.ctx, "hockey");
  await p.play(t.ctx, "beat");
  const ops = t.ops();
  expect(ops.filter((o) => o === "play.open")).toHaveLength(2);
  expect(ops.indexOf("play.close")).toBeGreaterThan(ops.indexOf("hockey"));
  expect(t.records.at(-1)).toMatchObject({ open: "beat" });
  expect(await p.play(t.ctx, "beat")).toContain("already open");
  await p.play(t.ctx, "chat");
  expect(t.records.at(-1)).not.toHaveProperty("open");
});

test("the state from the log: the last record, checked", () => {
  expect(playFrom([])).toEqual({ score: { you: 0, blob: 0 } });
  expect(
    playFrom([
      record({ open: "globe", score: { you: 1, blob: 2 } }),
      record({ open: "nope", score: { you: -1, blob: 2.5 } }),
    ]),
  ).toEqual({ score: { you: 0, blob: 0 } });
  expect(
    playFrom([record({ open: "hockey", score: { you: 3, blob: 1 } })]),
  ).toEqual({ open: "hockey", score: { you: 3, blob: 1 } });
});

/** An event in a log: what they typed, or a turn's start. */
const event = (payload: AgentEvent["payload"]): AgentEvent => ({
  sequence: 1,
  sessionId: "s",
  createdAt: new Date(0).toISOString(),
  sender: { kind: "user" },
  payload,
});
const said = (text: string) =>
  event({
    type: "echoCommand",
    command: { type: "prompt", turnId: "x", content: [{ type: "text", text }] },
  });
const starts = (turnId: string) => event({ type: "turnStart", turnId });

test("the note before a turn: what's open, that they've just come back, the score; from the log before the turn", () => {
  expect(playNote([said("hi"), starts("t")], "t")).toBeUndefined();
  const open = [record({ open: "hockey", score: { you: 3, blob: 2 } })];
  expect(playNote([...open, said("ha"), starts("t")], "t")).toBe(
    'Right now air hockey is open on their screen, and the chat has stepped aside (they come back with the "Back to chat" button). The air hockey score so far: them 3, you 2.',
  );
  // Back to chat (in code), then "pretty cool".
  const back = [...open, record({ score: { you: 3, blob: 2 } })];
  expect(playNote([...back, said("pretty cool"), starts("t")], "t")).toBe(
    "They just closed air hockey and are back in the chat with you. The air hockey score so far: them 3, you 2.",
  );
  // A turn later, they're simply in the chat.
  const later = [...back, said("pretty cool"), starts("t"), said("so")];
  expect(playNote([...later, starts("u")], "u")).toBe(
    "They're in the chat with you; nothing is open. The air hockey score so far: them 3, you 2.",
  );
  // What comes after the turn's start doesn't change its note.
  expect(
    playNote(
      [
        ...open,
        said("ha"),
        starts("t"),
        record({ score: { you: 0, blob: 0 } }),
      ],
      "t",
    ),
  ).toContain("air hockey is open");
});
