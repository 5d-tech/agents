// The page scene. It runs inside the host's sandboxed frame, where the
// bootstrap defines `window.scene`, and it only draws: PenGPT runs in the
// agent, and what reaches the page is finished strokes (src/page.ts):
//
//   pen.word    {run, ink, width, strokes}  one written word; the words of a
//                                           run flow as a paragraph
//   pen.stroke  {run, points}               one stroke of a drawing; drawings
//                                           one after another share a row
//   pen.clear   {}                          a clean page
//
// A live stroke is inked along its length, in the order the pen made it. A
// replayed one (reload, reopen) is simply there.

import type { JsonValue, SceneWindowApi } from "@portal-protocol/core/v1";
import {
  CLEAR,
  DRAWING,
  LINE,
  readStrokeData,
  readWord,
  STROKE,
  WORD,
} from "../page.ts";

declare global {
  interface Window {
    /** Defined by the host's bootstrap. */
    scene?: SceneWindowApi;
  }
}

const NS = "http://www.w3.org/2000/svg";
/** Wire units of stroke inked per millisecond, when nothing is waiting. */
const SPEED = 6;
/** With a backlog, the pen speeds up to clear it in about this long. */
const CATCH_UP_MS = 2200;

/** The page element with this id. */
function byId(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`the page has no #${id}`);
  return found;
}

const sheet = byId("sheet");
const page = byId("page");
const nib = byId("nib");

/** A stroke being inked. */
interface Job {
  path: SVGPathElement;
  length: number;
  done: number;
}
const queue: Job[] = [];
/** The run being added to, and the element its ink goes into. */
let run = "";
let holder: Element | undefined;
let last = 0;

/** The SVG path of a stroke; a single point becomes a dot. */
function pathData(stroke: number[]): string {
  const points: string[] = [];
  for (let i = 0; i + 1 < stroke.length; i += 2)
    points.push(`${stroke[i]} ${stroke[i + 1]}`);
  return points.length === 1 ? `M${points[0]}l1 0` : `M${points.join("L")}`;
}

/** Adds a stroke to `parent`: at once on replay, else queued for the pen. */
function ink(parent: Element, stroke: number[], replay: boolean): void {
  if (stroke.length < 2) return;
  const path = document.createElementNS(NS, "path");
  path.setAttribute("d", pathData(stroke));
  parent.append(path);
  if (replay) return;
  const length = path.getTotalLength();
  path.style.visibility = "hidden";
  path.style.strokeDasharray = `${length}`;
  path.style.strokeDashoffset = `${length}`;
  queue.push({ path, length, done: 0 });
}

/** A new SVG element with a class and a view box. */
function svg(className: string, viewBox: string): SVGSVGElement {
  const element = document.createElementNS(NS, "svg");
  element.setAttribute("class", className);
  element.setAttribute("viewBox", viewBox);
  return element;
}

/** Keeps the newest ink in view. */
function follow(replay: boolean): void {
  if (replay) sheet.scrollTop = sheet.scrollHeight;
  else sheet.scrollTo({ top: sheet.scrollHeight });
}

/** One written word, in its run's paragraph. */
function word(data: JsonValue, replay: boolean): void {
  const d = readWord(data);
  if (d.run !== run || !holder?.classList.contains("para")) {
    holder = document.createElement("div");
    holder.className = "para";
    page.append(holder);
    run = d.run;
  }
  const element = svg("word", `0 ${-LINE.top} ${d.width} ${LINE.height}`);
  element.style.setProperty("--w", String(d.width));
  element.style.stroke = d.ink;
  holder.append(element);
  for (const stroke of d.strokes) ink(element, stroke, replay);
  follow(replay);
}

/** One stroke of a drawing, in its run's square. */
function stroke(data: JsonValue, replay: boolean): void {
  const d = readStrokeData(data);
  if (d.run !== run || !holder?.classList.contains("drawing")) {
    // Drawings made one after another sit side by side.
    let row = page.lastElementChild;
    if (!row?.classList.contains("row")) {
      row = document.createElement("div");
      row.className = "row";
      page.append(row);
    }
    holder = svg(
      "drawing",
      `${-DRAWING} ${-DRAWING} ${2 * DRAWING} ${2 * DRAWING}`,
    );
    row.append(holder);
    run = d.run;
    follow(replay);
  }
  ink(holder, d.points, replay);
}

/** A clean page. */
function clear(): void {
  page.replaceChildren();
  queue.length = 0;
  run = "";
  holder = undefined;
}

/** Inks the queued strokes, a little each frame. */
function frame(now: number): void {
  const ms = Math.min(now - last, 100);
  last = now;
  let waiting = 0;
  for (const job of queue) waiting += job.length - job.done;
  let budget = ms * Math.max(SPEED, waiting / CATCH_UP_MS);
  while (budget > 0 && queue.length) {
    const job = queue[0];
    if (!job) break;
    const take = Math.min(budget, job.length - job.done);
    job.done += take;
    budget -= take;
    job.path.style.visibility = "";
    job.path.style.strokeDashoffset = `${job.length - job.done}`;
    if (job.done >= job.length) {
      job.path.style.strokeDasharray = "";
      job.path.style.strokeDashoffset = "";
      queue.shift();
    } else if (take === 0) break;
  }
  requestAnimationFrame(frame);
}

/** Handles one page event. */
export function handlePageEvent(
  name: string,
  data: JsonValue,
  replay: boolean,
): void {
  if (name === WORD) word(data, replay);
  else if (name === STROKE) stroke(data, replay);
  else if (name === CLEAR) clear();
}

const api = window.scene;
if (api) {
  // Registered synchronously, before anything awaits, so that the host's
  // replay is not missed.
  api.onEvent((event, replay) => {
    const p = event.payload;
    if (p.type === "custom" && !event.commandId) {
      handlePageEvent(p.name, p.data, replay);
      return;
    }
    if (replay) return;
    if (p.type === "turnStart") nib.classList.add("on");
    else if (p.type === "turnEnd") nib.classList.remove("on");
  });
}
requestAnimationFrame(frame);
