// The blackboard scene. Runs inside the host's sandboxed frame, where the
// bootstrap defines `window.scene`. Opened as a plain file (no `window.scene`)
// it starts in dev mode with a panel for typing SVG board elements (dev.ts).
//
// Contract with the harness (src/harness), see src/board/wire.ts:
//   board.draw     {id, ops, glyphs?}   draw an object (replaces one with the same id)
//   board.erase    {ids}                remove objects
//   board.update   {id, dx, dy, k?, color?} move / scale (cumulative) / recolor an object
//   board.view     {rect?}              fit a region (grid units) when things overflow
//   board.control  {controls}           live controls: speed, stop, resume, clear
//   board.ops      {ops}                old sessions: object-less ink
//   board.look     {round, critique…}   a record of the agent checking its drawing (no ink)
// It also reads the conversation's own events: a prompt echo or turnStart puts
// the cursor in its "thinking" pose until the turn's first board event.
//
// Replay (reload, reopen) applies everything at once, with no cursor motion.
// On replay, speed controls still set the session's speeds and clear still
// wipes; stop and resume are ignored (a replayed board is never paused).

import { Animator, Board } from "@agency/chalk/canvas/board";
import { Player } from "@agency/chalk/canvas/player";
import { COMMAND_HELP } from "@agency/chalk/commands";
import { num } from "@agency/chalk/num";
import { type Control, clampPace } from "@agency/chalk/ops";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  fields,
  readControls,
  readGlyphs,
  readNumber,
  readNumbers,
  readOps,
  readString,
  readStrings,
} from "../board/decode.ts";
import {
  CONTROL,
  DRAW,
  ERASE,
  LEGACY_OPS,
  LOOK,
  UNIT,
  UPDATE,
  VIEW,
} from "../board/wire.ts";
import { startDevMode } from "./dev.ts";
import { byId } from "./dom.ts";
import { Timing } from "./timing.ts";

const stage = byId("stage");
const cursor = byId("cursor");
const hint = byId("hint");
const board = new Board(stage);
const animator = new Animator(board, cursor);
const player = new Player(animator);
const timing = new Timing(byId("timing"));

board.onFirstInk = () => {
  timing.mark("ink");
  hint.classList.add("gone");
};
player.onPlay = (steps) => {
  if (!board.isEmpty || steps.some((s) => s.kind === "stroke"))
    hint.classList.add("gone");
};

/** Applies live controls. On replay only the lasting ones (speed, clear). */
export function applyControls(
  controls: Control[],
  replay: boolean,
  turnId?: string,
): void {
  player.controls(controls, replay, turnId);
}

/**
 * Handles one board event. Shared by the host bridge, the dev page and the
 * eval (which replays recorded events).
 */
export function handleBoardEvent(
  name: string,
  data: JsonValue,
  replay: boolean,
  turnId?: string,
): void {
  if (name === LOOK) return;
  const d = fields(data);
  const live = !replay;
  if (live && name !== CONTROL) {
    timing.mark("ops");
    player.live(turnId);
  }
  if (name === DRAW) {
    const id = readString(d.id);
    if (!id) return;
    player.draw(id, readOps(d.ops), readGlyphs(d.glyphs), {
      instant: replay,
      fix: d.fix === true,
    });
  } else if (name === ERASE) {
    player.erase(readStrings(d.ids), replay);
  } else if (name === UPDATE) {
    const id = readString(d.id);
    if (!id) return;
    const color = readString(d.color);
    const k = readNumber(d.k) ?? 0;
    player.play(
      [
        {
          kind: "update",
          id,
          dx: readNumber(d.dx) ?? 0,
          dy: readNumber(d.dy) ?? 0,
          k: k > 0.01 && k < 100 ? k : 1,
          color: color && /^#[0-9a-f]{6}$/i.test(color) ? color : undefined,
        },
      ],
      replay,
    );
  } else if (name === VIEW) {
    const r = readNumbers(d.rect, 4);
    player.play(
      [
        {
          kind: "view",
          rect: r
            ? [
                num(r, 0) * UNIT,
                num(r, 1) * UNIT,
                num(r, 2) * UNIT,
                num(r, 3) * UNIT,
              ]
            : undefined,
        },
      ],
      replay,
    );
  } else if (name === LEGACY_OPS) {
    player.play(player.plan(readOps(d.ops), ""), replay);
  } else if (name === CONTROL) {
    const controls = readControls(d.controls);
    if (live) animator.setThinking(false);
    applyControls(controls, replay, turnId);
  }
}

export function clearBoard(): void {
  player.clear(true);
}

export function setThinking(on: boolean): void {
  animator.setThinking(on);
}

// The info button: lists the instant commands (the ones handled without the
// model), so nothing hard-coded is hidden from the user.
const info = byId("info");
const infoPanel = byId("info-panel");
infoPanel.innerHTML = `<b>Instant commands</b><p>Type these in the chat. They act right away, even mid-drawing:</p><dl>${COMMAND_HELP.map(
  ([phrase, what]) => `<dt>${phrase}</dt><dd>${what}</dd>`,
).join(
  "",
)}</dl><p class="note">Anything else, in your own words, works too: it just takes a moment longer.</p>`;
info.addEventListener("click", () => {
  infoPanel.hidden = !infoPanel.hidden;
});

const api = window.scene;

if (api) {
  // Handlers are registered synchronously, before anything awaits, so the
  // host's init and replay are not missed.
  api.onInit((state) => {
    const settings = fields(state);
    const debug = settings.debug === true || location.hash.includes("debug");
    timing.enable(debug);
    // The agent's default pace; `pace` ops in the stream override it.
    const pace = readNumber(settings.pace);
    if (pace !== undefined) player.pen.pace = clampPace(pace);
  });
  api.onEvent((event, replay) => {
    const p = event.payload;
    if (p.type === "custom" && p.name && !event.commandId) {
      handleBoardEvent(p.name, p.data, replay, p.turnId);
      return;
    }
    if (replay) return;
    if (p.type === "echoCommand" && p.command?.type === "prompt") {
      timing.start();
      animator.setThinking(true);
    } else if (p.type === "turnStart") {
      timing.mark("turn");
      animator.setThinking(true);
    } else if (p.type === "turnEnd") {
      animator.setThinking(false);
    }
  });
  api.onStatus(() => {});
} else {
  timing.enable(true);
  startDevMode({
    handleBoardEvent,
    applyControls,
    clearBoard,
    setThinking,
    timing,
    animator,
  });
}
