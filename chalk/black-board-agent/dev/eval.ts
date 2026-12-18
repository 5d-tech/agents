// The eval: runs the benchmark cases against a running agent, checks each reply,
// renders the board after every step, and writes a contact sheet.
//   bun dev/eval.ts <outDir> [baseUrl] [filter]
//     baseUrl default http://localhost:4761 (an `aex run … --port 4761` VM)
//     filter  only cases whose name contains it
// Output: <outDir>/index.html (contact sheet), results.json, one PNG per step.
// When the agent looked at its drawing and fixed it, the sheet shows the first
// draft next to the result. Developer tool only; quality is judged by a person.

import { mkdirSync } from "node:fs";
import { launchChrome } from "@agency/chalk/dev/chrome";
import { boardStrokes, inkMs } from "@agency/chalk/raster";
import { FIX_SPEEDUP } from "@agency/chalk/strokes";
import { AgentClient, type AgentEvent } from "@portal-protocol/core/v1";
import {
  fields,
  readDraw,
  readLook,
  readString,
  readStrings,
} from "../src/board/decode.ts";
import { BoardState, type LogEvent } from "../src/board/state.ts";
import { DRAW, type DrawData, ERASE, LOOK } from "../src/board/wire.ts";
import { currentSceneId } from "../src/harness/agent.ts";

/** One case: a conversation, one session, prompts sent in order. */
const CASES: { name: string; prompts: string[] }[] = [
  { name: "circle", prompts: ["draw a circle"] },
  { name: "square-top-left", prompts: ["draw a square in the top left"] },
  { name: "hello", prompts: ["write hello world"] },
  { name: "smiley", prompts: ["draw a smiley face"] },
  { name: "house", prompts: ["draw a house"] },
  { name: "tree", prompts: ["draw a tree"] },
  { name: "cat", prompts: ["draw a cat"] },
  { name: "car", prompts: ["draw a car"] },
  { name: "stick-figure", prompts: ["draw a stick figure waving"] },
  { name: "flower", prompts: ["draw a flower"] },
  { name: "triangle-in-circle", prompts: ["draw a triangle inside a circle"] },
  { name: "sun-over-house", prompts: ["draw a sun over a house"] },
  { name: "emc2", prompts: ["write E = mc^2"] },
  {
    name: "labelled-triangle",
    prompts: ["draw a right triangle and label the sides a, b and c"],
  },
  { name: "graph", prompts: ["draw axes and the graph of y = x^2"] },
  {
    name: "solar",
    prompts: ["draw the sun and the earth with an arrow showing the orbit"],
  },
  { name: "list", prompts: ["write a shopping list: eggs, milk, bread"] },
  {
    name: "seq-shapes",
    prompts: [
      "draw a circle",
      "add a square to its right",
      "make the circle red",
      "add a triangle above them",
    ],
  },
  {
    name: "seq-face",
    prompts: ["draw a face", "give it a hat", "add the word Bob under it"],
  },
  {
    name: "seq-clear",
    prompts: ["draw a star", "clear the board and draw a moon"],
  },
  {
    name: "cube",
    prompts: [
      "draw a cube",
      "you're missing an edge",
      "label the corners A to H",
    ],
  },
  {
    name: "seq-edit",
    prompts: [
      "draw a sun over a house",
      "make the sun bigger and orange",
      "move the house to the left",
      "erase the sun",
    ],
  },
  { name: "schrodinger", prompts: ["write the Schrödinger equation"] },
  { name: "quadratic", prompts: ["write the quadratic formula"] },
  // Engine v2: crowding, making room, adding without redrawing.
  { name: "crowd", prompts: ["draw a house, a tree and a car"] },
  { name: "room", prompts: ["draw a big sun", "add a house and a tree"] },
  {
    name: "add-parts",
    prompts: ["draw a face", "add ears", "add a hat", "write Bob under it"],
  },
  { name: "chimney", prompts: ["draw a house", "add a chimney to the house"] },
  {
    name: "notes",
    prompts: [
      "write E = mc^2",
      "draw a triangle",
      "write the quadratic formula",
      "draw a cube",
    ],
  },
  { name: "flower8", prompts: ["draw a flower with 8 petals"] },
  { name: "bicycle", prompts: ["draw a bicycle"] },
  { name: "orbit", prompts: ["draw the earth orbiting the sun"] },
  // Overlap that's meant: the person stands in front, the house stays as it was.
  {
    name: "front",
    prompts: ["draw a house", "draw a person standing in front of the house"],
  },
  // Phase F: detail on request, and refining step by step.
  {
    name: "portrait",
    prompts: ["draw a detailed portrait of a woman's face, with shading"],
  },
  { name: "mona-lisa", prompts: ["draw the Mona Lisa"] },
  {
    name: "refine-face",
    prompts: [
      "draw a face",
      "make it more detailed",
      "make it look more realistic, add shading",
    ],
  },
  { name: "detailed-cat", prompts: ["draw a detailed, realistic cat"] },
  { name: "tex-words", prompts: ["write E = mc^2 and explain each letter"] },
  { name: "redo", prompts: ["draw a dog", "no, try again, a better dog"] },
  // Canvas stories (2026-10-20): one board that grows and changes request by request.
  {
    name: "canvas-fight",
    prompts: [
      "draw a cat and a dog",
      "have the cat and dog fight",
      "add a house in the background",
      "make the house look more cozy",
      "add a barbecue",
      "add a family chasing after the cat and dog to make the fight stop",
    ],
  },
  {
    name: "canvas-edits",
    prompts: [
      "draw a tree with a bench next to it",
      "move the bench to the other side of the tree",
      "make it an autumn tree with orange leaves",
      "erase the back of the bench",
      "make the whole scene look nicer",
    ],
  },
  {
    name: "canvas-fourier",
    prompts: [
      "show me the Fourier series definition",
      "express graphs of a wave decomposition within the definition",
      "add palm trees to the side to make it look nice",
    ],
  },
  {
    name: "canvas-night",
    prompts: [
      "draw a lighthouse on a cliff at night",
      "add waves crashing below",
      "add a moon and some stars",
    ],
  },
];

const out = process.argv[2];
if (!out) throw new Error("usage: bun dev/eval.ts <outDir> [baseUrl] [filter]");
const baseUrl = process.argv[3] ?? "http://localhost:4761";
const filter = process.argv[4];
mkdirSync(out, { recursive: true });

/** Elements drawn past the board's edge (board px). */
function outOfBounds(draws: DrawData[]): number {
  return draws.filter(
    (d) =>
      d.bbox[0] < 0 || d.bbox[1] < 0 || d.bbox[2] > 1600 || d.bbox[3] > 900,
  ).length;
}

type BoardEvent = LogEvent;
const isFix = (e: BoardEvent) => !!fields(e.data).fix;

/** How many fixes the person would see drawn, and how many replace ink unseen. */
interface FixVisibility {
  visible: number;
  silent: number;
}

/**
 * Which fixes the person would see. A simulated pen draws each object when it
 * arrives or when the pen is free, for its chalk time; a fix to an object the
 * pen hasn't started replaces it unseen (the scene's dropQueued), others are
 * drawn over ink. Travel and pauses are left out, so it's an estimate.
 */
function fixVisibility(timed: { e: BoardEvent; at: number }[]): FixVisibility {
  const blocks: {
    id: string;
    arrive: number;
    dur: number;
    removed: boolean;
  }[] = [];
  const startOf = (b: (typeof blocks)[number]) => {
    let free = 0;
    for (const x of blocks) {
      if (x.removed) continue;
      const start = Math.max(x.arrive, free);
      if (x === b) return start;
      free = start + x.dur;
    }
    return Number.POSITIVE_INFINITY;
  };
  let visible = 0;
  let silent = 0;
  for (const { e, at } of timed) {
    const d = fields(e.data);
    const id = readString(d.id);
    const ids =
      e.name === DRAW && id
        ? [id]
        : e.name === ERASE && Array.isArray(d.ids)
          ? readStrings(d.ids)
          : [];
    if (!ids.length) continue;
    if (isFix(e)) {
      const queued = ids.map((id) =>
        blocks.findLast((b) => b.id === id && !b.removed),
      );
      if (queued.every((b) => b && startOf(b) > at)) {
        for (const b of queued) if (b) b.removed = true;
        silent++;
      } else visible++;
    }
    if (e.name === DRAW && id)
      blocks.push({
        id,
        arrive: at,
        dur:
          inkMs(boardStrokes(BoardState.fold([e]).items())) /
          (isFix(e) ? FIX_SPEEDUP : 1),
        removed: false,
      });
  }
  return { visible, silent };
}

interface Step {
  prompt: string;
  firstMs: number;
  doneMs: number;
  ops: number;
  /** Board events from looking at the drawing (fixes). */
  fixes: number;
  /** Fixes drawn over ink the person had seen, and fixes that replaced something not drawn yet. */
  visibleFixes: number;
  silentFixes: number;
  /** Each look: its critique, or why it failed. */
  looks: string[];
  /** About how long the chalk takes for this step's first draft, ms. */
  chalkMs: number;
  outOfBounds: number;
  /** Objects already on the board that this step drew again. */
  redrawn: number;
  said: string;
  /** What this step did, as the elements written (fixes marked). */
  lines: string;
  /** The session's board events up to this step (replayed to render it). */
  board: BoardEvent[];
  /** The same, without this step's fixes. */
  draft: BoardEvent[];
  png: string;
}

const client = new AgentClient({ baseUrl });
const results: { name: string; steps: Step[] }[] = [];

for (const c of CASES.filter((c) => !filter || c.name.includes(filter))) {
  const session = await client.createSession();
  await session.connect();
  const deadline = Date.now() + 15000;
  while (!currentSceneId(session.log) && Date.now() < deadline)
    await Bun.sleep(10);
  const steps: Step[] = [];
  for (const [i, prompt] of c.prompts.entries()) {
    const before = session.log.length;
    const t0 = performance.now();
    let first = 0;
    const seen = new Map<AgentEvent, number>();
    const sweep = () => {
      for (const e of session.log.slice(before)) {
        if (seen.has(e)) continue;
        seen.set(e, performance.now() - t0);
        if (
          !first &&
          e.payload.type === "custom" &&
          e.payload.name.startsWith("board.")
        )
          first = performance.now() - t0;
      }
    };
    const watch = setInterval(sweep, 2);
    await session.promptAndWait(prompt);
    sweep();
    clearInterval(watch);
    const done = performance.now() - t0;
    const events = session.log.slice(before);
    const all = events.flatMap((e) =>
      e.payload.type === "custom"
        ? [{ name: e.payload.name, data: e.payload.data }]
        : [],
    );
    const custom = all.filter((e) => e.name !== LOOK);
    const looks = all
      .filter((e) => e.name === LOOK)
      .map((e) => readLook(e.data))
      .map((l) =>
        l.error
          ? `${l.kind ?? "look"} ${l.round} failed: ${l.error}`
          : l.kind === "check"
            ? `check ${l.round}: ${l.undone ? "UNDONE" : "kept"} (${l.critique || "-"})`
            : `look ${l.round}: ${l.critique || "-"} (${l.fixes} changes)${l.measured.length ? ` · measured: ${l.measured.join("; ")}` : ""}`,
      );
    const draws = custom.flatMap((e): DrawData[] => {
      const draw = e.name === DRAW ? readDraw(e.data) : undefined;
      return draw ? [draw] : [];
    });
    // Everything the board has received so far in this session, to replay.
    const board = session.log.flatMap((e) =>
      e.payload.type === "custom" && !e.commandId
        ? [{ name: e.payload.name, data: e.payload.data }]
        : [],
    );
    const boardOf = (log: AgentEvent[]) =>
      log.flatMap((e) =>
        e.payload.type === "custom" && !e.commandId
          ? [{ name: e.payload.name, data: e.payload.data }]
          : [],
      );
    const earlier = boardOf(session.log.slice(0, before));
    const step = boardOf(events);
    const before_ = BoardState.fold(earlier);
    const redrawn = new Set(
      draws
        .filter((d) => !d.fix)
        .map((d) => d.id)
        .filter((id) => before_.has(id)),
    ).size;
    const fixes = custom.filter(isFix).length;
    const { visible: visibleFixes, silent: silentFixes } = fixVisibility(
      events.flatMap((e) =>
        e.payload.type === "custom" && e.payload.name !== LOOK
          ? [
              {
                e: { name: e.payload.name, data: e.payload.data },
                at: seen.get(e) ?? done,
              },
            ]
          : [],
      ),
    );
    const draft = [...earlier, ...step.filter((e) => !isFix(e))];
    const drafted = BoardState.fold(step.filter((e) => !isFix(e)));
    const chalkMs = inkMs(boardStrokes(drafted.items()));
    const lines = custom
      .map(
        (e) =>
          `${isFix(e) ? "fix: " : ""}${readString(fields(e.data).line) ?? e.name}`,
      )
      .join("\n");
    const said = events
      .flatMap((e) =>
        e.payload.type === "messageEnd" ? e.payload.content : [],
      )
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("");
    steps.push({
      prompt,
      firstMs: Math.round(first),
      doneMs: Math.round(done),
      ops: custom.length,
      fixes,
      visibleFixes,
      silentFixes,
      looks,
      chalkMs,
      outOfBounds: outOfBounds(draws),
      redrawn,
      said,
      lines,
      board,
      draft,
      png: `${c.name}-${i}.png`,
    });
    console.log(
      `${c.name} #${i} "${prompt}" first=${Math.round(first)}ms done=${Math.round(done)}ms chalk≈${chalkMs}ms events=${custom.length} fixes=${fixes} (seen ${visibleFixes}, unseen ${silentFixes}) oob=${outOfBounds(draws)} redrawn=${redrawn}`,
    );
  }
  session.dispose();
  results.push({ name: c.name, steps });
}

// Render each step's board with the real renderer (instant, as on replay).
const browser = await launchChrome();
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
await page.goto(`file://${process.cwd()}/dist/board.dev.html`);
const shoot = async (events: BoardEvent[], file: string) => {
  // Sent as text: the events are JSON, and a recursive JSON type is too deep
  // for playwright's argument types.
  await page.evaluate((json) => {
    window.__events?.(JSON.parse(json));
  }, JSON.stringify(events));
  await page.evaluate(() => {
    for (const id of ["dev", "timing"]) {
      const panel = document.getElementById(id);
      if (panel) panel.hidden = true;
    }
  });
  await page.screenshot({ path: `${out}/${file}` });
};
for (const r of results)
  for (const s of r.steps) {
    await shoot(s.board, s.png);
    if (s.fixes) await shoot(s.draft, s.png.replace(/\.png$/, "-draft.png"));
  }
await browser.close();

// Summary + contact sheet.
const all = results.flatMap((r) => r.steps);
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
const pct = (xs: number[], p: number) =>
  sorted(xs)[Math.min(xs.length - 1, Math.floor(xs.length * p))] ?? 0;
const firsts = all.map((s) => s.firstMs).filter((x) => x > 0);
const summary = {
  when: new Date().toISOString(),
  steps: all.length,
  firstOpP50: pct(firsts, 0.5),
  firstOpP95: pct(firsts, 0.95),
  doneP50: pct(
    all.map((s) => s.doneMs),
    0.5,
  ),
  noDrawing: all.filter((s) => s.ops === 0).length,
  outOfBoundsOps: all.reduce((n, s) => n + s.outOfBounds, 0),
  /** Steps the look fixed / steps that redrew things they had no need to. */
  fixedSteps: all.filter((s) => s.fixes > 0).length,
  visibleFixes: all.reduce((n, s) => n + s.visibleFixes, 0),
  silentFixes: all.reduce((n, s) => n + s.silentFixes, 0),
  redrawSteps: all.filter((s) => s.redrawn > 0).length,
  /** Steps whose turn (looks included) ended after the chalk would have: a visible wait. */
  lookedPastChalk: all.filter(
    (s) => s.firstMs > 0 && s.doneMs > s.firstMs + s.chalkMs,
  ).length,
};
await Bun.write(
  `${out}/results.json`,
  JSON.stringify(
    {
      summary,
      results: results.map((r) => ({
        ...r,
        steps: r.steps.map(({ board: _, draft: __, ...rest }) => rest),
      })),
    },
    null,
    2,
  ),
);

const ESCAPES = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
]);
const esc = (t: string) => t.replace(/[&<>]/g, (ch) => ESCAPES.get(ch) ?? ch);
const cards = results
  .map(
    (r) =>
      `<section><h2>${esc(r.name)}</h2><div class="steps">${r.steps
        .map(
          (
            s,
          ) => `<figure>${s.fixes ? `<img class="draft" src="${s.png.replace(/\.png$/, "-draft.png")}" loading="lazy" title="first draft">` : ""}<img src="${s.png}" loading="lazy"><figcaption><b>${esc(s.prompt)}</b><br>
first ${s.firstMs} ms · done ${s.doneMs} ms · chalk ≈${s.chalkMs} ms · ${s.ops} events${s.fixes ? ` · <span class="fix">${s.fixes} fixes (draft above)</span>` : ""}${s.outOfBounds ? ` · <span class="bad">${s.outOfBounds} out of bounds</span>` : ""}${s.redrawn ? ` · <span class="bad">redrew ${s.redrawn}</span>` : ""}${s.said ? `<br><i>${esc(s.said)}</i>` : ""}${s.looks.map((l) => `<br><span class="look">${esc(l)}</span>`).join("")}
<details><summary>lines</summary><pre>${esc(s.lines)}</pre></details></figcaption></figure>`,
        )
        .join("")}</div></section>`,
  )
  .join("\n");
await Bun.write(
  `${out}/index.html`,
  `<!doctype html><meta charset="utf-8"><title>Blackboard eval</title>
<style>body{font:14px system-ui;background:#111;color:#ddd;margin:16px}h2{font-size:15px;margin:18px 0 6px}
.steps{display:flex;gap:10px;flex-wrap:wrap}figure{margin:0;width:400px}img{width:400px;border:1px solid #333}
figcaption{font-size:12px;color:#aaa}.bad{color:#ff6b6b}.fix{color:#ffd23f}img.draft{opacity:.75;border-color:#5a4a10}.look{color:#8fb8de}pre{white-space:pre-wrap;font-size:11px}</style>
<h1>Blackboard eval · ${esc(summary.when)}</h1>
<p>${summary.steps} steps · first op p50 ${summary.firstOpP50} ms, p95 ${summary.firstOpP95} ms · done p50 ${summary.doneP50} ms · no drawing ${summary.noDrawing} · out-of-bounds ops ${summary.outOfBoundsOps} · steps fixed by a look ${summary.fixedSteps} (fixes seen ${summary.visibleFixes}, unseen ${summary.silentFixes}) · steps that redrew ${summary.redrawSteps} · turns that outlasted the chalk ${summary.lookedPastChalk}</p>
${cards}`,
);
console.log(JSON.stringify(summary));
process.exit(0);
