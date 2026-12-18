// Dev mode: the scene opened as a plain file, with no host. A panel to type
// SVG board elements (@agency/chalk/svg) and play them three ways, through the
// same board state the harness uses (minus LaTeX typesetting, harness-only):
//   Draw    all elements at once (what a finished reply looks like)
//   Stream  a fake model: a "thinking" pause, then one element at a time
//   Instant drawn with no motion (what a replay looks like)
// Also a command box (instant commands), and window.__events(events) for
// scripts that replay recorded board events (dev/eval.ts). ` toggles the panel.

import type { Animator } from "@agency/chalk/canvas/board";
import { matchCommand } from "@agency/chalk/commands";
import type { Control } from "@agency/chalk/ops";
import { ElementStream, parseElement } from "@agency/chalk/svg";
import type { JsonValue } from "@portal-protocol/core/v1";
import { BoardState } from "../board/state.ts";
import { CONTROL } from "../board/wire.ts";
import { find } from "./dom.ts";
import type { Timing } from "./timing.ts";

interface DevDeps {
  handleBoardEvent(
    name: string,
    data: JsonValue,
    replay: boolean,
    turnId?: string,
  ): void;
  applyControls(controls: Control[], replay: boolean): void;
  clearBoard(): void;
  setThinking(on: boolean): void;
  timing: Timing;
  animator: Animator;
}

const SAMPLES = new Map<string, string>([
  ["circle", '<circle id="c" cx="800" cy="450" r="200"/>'],
  [
    "hello world",
    '<text id="t" x="800" y="470" font-size="80" text-anchor="middle" fill="yellow">Hello world</text>',
  ],
  [
    "smiley",
    [
      '<circle id="face" cx="800" cy="450" r="220" stroke="yellow"/>',
      '<circle id="face.eyel" cx="720" cy="390" r="14" fill="white"/>',
      '<circle id="face.eyer" cx="880" cy="390" r="14" fill="white"/>',
      '<path id="face.mouth" d="M 680 500 Q 800 610 920 500"/>',
    ].join("\n"),
  ],
  [
    "house",
    [
      "<!-- plan: walls, roof, chimney, door with knob, two windows, sun -->",
      '<rect id="house" x="550" y="420" width="500" height="350"/>',
      '<polygon id="house.roof" points="510,420 800,220 1090,420" stroke="red"/>',
      '<polyline id="house.chimney" points="920,303 920,250 980,250 980,345" stroke="red"/>',
      '<rect id="house.door" x="745" y="620" width="110" height="150" stroke="yellow"/>',
      '<circle id="house.knob" cx="837" cy="700" r="6" stroke="yellow" fill="yellow"/>',
      '<rect id="house.windowl" x="605" y="480" width="110" height="95" stroke="blue"/>',
      '<rect id="house.windowr" x="885" y="480" width="110" height="95" stroke="blue"/>',
      '<circle id="sun" cx="1350" cy="160" r="70" stroke="yellow" fill="yellow"/>',
      '<text id="label" x="800" y="840" font-size="48" text-anchor="middle" fill="green">My house</text>',
    ].join("\n"),
  ],
  [
    "apple",
    [
      "<!-- plan: body with top dip, stem, leaf with vein, shadow side, cast shadow, highlight, speckles -->",
      '<path id="apple" d="M 800 330 C 870 270 1010 290 1030 430 C 1050 580 940 720 830 700 C 810 696 790 696 770 700 C 660 720 550 580 570 430 C 590 290 730 270 800 330 Z" stroke="red"/>',
      '<path id="apple.stem" d="M 800 330 C 795 290 805 250 830 220" stroke="brown" stroke-width="6"/>',
      '<path id="apple.leaf" d="M 815 260 C 860 210 930 210 960 235 C 920 275 860 285 815 260 Z" stroke="green" fill="green" fill-opacity="0.4" hatch-angle="-20"/>',
      '<path id="apple.vein" d="M 820 258 Q 890 240 955 236" stroke="green" stroke-width="2"/>',
      '<path id="apple.shadow" d="M 960 330 C 1050 420 1040 600 900 690 C 980 600 1000 450 960 330 Z" stroke="none" fill="red" fill-opacity="0.7" hatch-angle="60"/>',
      '<ellipse id="apple.cast" cx="830" cy="735" rx="230" ry="28" stroke="none" fill="gray" fill-opacity="0.4" hatch-angle="0"/>',
      '<path id="apple.light" d="M 660 400 Q 680 350 730 335" stroke="white" stroke-width="5" stroke-opacity="0.8"/>',
      '<path id="apple.speckles" d="M 700 520 l 3 4 M 760 600 l 3 4 M 880 480 l 3 4 M 640 580 l 3 4 M 930 560 l 3 4" stroke="yellow" stroke-width="2" stroke-opacity="0.6"/>',
    ].join("\n"),
  ],
  [
    "graph",
    [
      '<line id="ax.x" x1="450" y1="750" x2="1150" y2="750" marker-end="arrow"/>',
      '<line id="ax.y" x1="800" y1="800" x2="800" y2="150" marker-end="arrow"/>',
      '<polyline id="ax.f" points="500,210 550,375 600,510 650,615 700,690 750,735 800,750 850,735 900,690 950,615 1000,510 1050,375 1100,210" stroke="yellow"/>',
      '<tex id="ax.fl" x="1120" y="230" font-size="44">y = x^2</tex>',
    ].join("\n"),
  ],
  [
    "edits",
    [
      '<circle id="sun" cx="400" cy="300" r="100" stroke="yellow"/>',
      '<rect id="box" x="650" y="250" width="300" height="200"/>',
      '<circle id="sun" cx="300" cy="200" r="140" stroke="orange"/>',
      '<erase id="box"/>',
    ].join("\n"),
  ],
  [
    "styles",
    [
      '<ellipse id="orbit" cx="800" cy="450" rx="400" ry="180" stroke="gray" stroke-dasharray="10 8"/>',
      '<circle id="sun" cx="800" cy="450" r="70" stroke="yellow" fill="yellow"/>',
      '<path id="spin" d="M 1100 250 A 400 180 0 0 1 1200 420" stroke="orange" marker-end="arrow"/>',
      '<rect id="tag" x="100" y="700" width="260" height="100" rx="20" stroke="pink" transform="rotate(-10 230 750)"/>',
    ].join("\n"),
  ],
]);

const SLOW_THINK_MS = 450;
const LINE_MS = 110;

export function startDevMode(deps: DevDeps): void {
  let state = new BoardState();
  const run = (element: string, replay: boolean): string | undefined => {
    const stmt = parseElement(element);
    if (stmt.t === "skip") return stmt.reason;
    if (stmt.t === "control") deps.applyControls([stmt.control], replay);
    const applied = state.apply(stmt);
    if (applied.cleared)
      deps.handleBoardEvent(
        CONTROL,
        { controls: [{ action: "clear" }] },
        replay,
      );
    for (const e of applied.events)
      deps.handleBoardEvent(e.name, e.data, replay, "dev");
    return applied.note;
  };
  const elements = (text: string) => {
    const stream = new ElementStream();
    return [...stream.push(text), ...stream.end()];
  };

  // For scripts: play recorded events onto a clean board, at once (as a
  // replay) or live with the cursor.
  window.__events = (events, live) => {
    deps.animator.finishAll();
    deps.clearBoard();
    for (const e of events) deps.handleBoardEvent(e.name, e.data, !live);
  };
  // For dev scripts (dev/live-check.ts): the animator, to read busy/paused.
  window.__animator = deps.animator;

  const panel = document.createElement("div");
  panel.id = "dev";
  panel.innerHTML = `
    <div class="dev-row"><strong>Blackboard dev</strong><span class="dev-hint">\` hides this</span></div>
    <div class="dev-row" id="dev-samples"></div>
    <textarea id="dev-text" spellcheck="false"></textarea>
    <div class="dev-row">
      <button type="button" data-act="draw">Draw</button>
      <button type="button" data-act="stream">Stream</button>
      <button type="button" data-act="instant">Instant</button>
      <button type="button" data-act="clear">Clear</button>
    </div>
    <div class="dev-row"><input id="dev-cmd" placeholder="command: faster, stop, text slower…" spellcheck="false"></div>
    <div class="dev-row dev-hint" id="dev-status"></div>`;
  document.body.appendChild(panel);
  const text = find(panel, "#dev-text", HTMLTextAreaElement);
  const status = find(panel, "#dev-status", HTMLElement);
  const samples = find(panel, "#dev-samples", HTMLElement);
  text.value = SAMPLES.get("house") ?? "";

  for (const [name, sample] of SAMPLES) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.addEventListener("click", () => {
      text.value = sample;
    });
    samples.appendChild(b);
  }

  const runAll = (replay: boolean) => {
    const notes = elements(text.value)
      .map((el) => run(el, replay))
      .filter(Boolean);
    status.textContent = notes.length ? notes.join("; ") : "";
  };

  let streamRun = 0;
  const stream = async () => {
    const id = ++streamRun;
    deps.timing.start();
    deps.setThinking(true);
    await new Promise((r) => setTimeout(r, SLOW_THINK_MS));
    for (const el of elements(text.value)) {
      if (id !== streamRun) return;
      run(el, false);
      await new Promise((r) => setTimeout(r, LINE_MS));
    }
  };

  const reset = () => {
    streamRun++;
    deps.animator.finishAll();
    deps.clearBoard();
    state = new BoardState();
  };

  const cmd = find(panel, "#dev-cmd", HTMLInputElement);
  cmd.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const controls = matchCommand(cmd.value);
    status.textContent = controls
      ? `instant: ${JSON.stringify(controls)}`
      : "not an instant command (would go to the model)";
    if (controls) {
      deps.applyControls(controls, false);
      if (controls.some((c) => c.action === "clear")) state = new BoardState();
    }
    cmd.value = "";
  });

  panel.addEventListener("click", (e) => {
    const act =
      e.target instanceof HTMLElement ? e.target.dataset.act : undefined;
    if (!act) return;
    if (act === "clear") return reset();
    if (act === "draw") {
      deps.timing.start();
      runAll(false);
    } else if (act === "instant") runAll(true);
    else if (act === "stream") void stream();
  });

  window.addEventListener("keydown", (e) => {
    if (
      e.key === "`" &&
      document.activeElement !== text &&
      document.activeElement !== cmd
    )
      panel.hidden = !panel.hidden;
  });
}
