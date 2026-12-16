// Creations: what Bob makes, as data. Pure functions, no
// I/O: what's in the log about each creation, the checks a script passes
// before it's stored, the ops that carry it to the scene, the scene's report
// put back together, and what to do with it.
//
// A creation is one script, written by the maker model, that calls
// `Bob.creation((kit, THREE) => …)` (stage/runtime/). Every version goes
// to the scene in `creation.code` ops, then `creation.load` asks the scene to
// check it, hidden. The scene's `creation.report` comes back in parts; the
// harness (direct.ts) decides from it: a fix round, a look round, show it, or
// give up. Everything is in the log, so the state is rebuilt from it.

import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import {
  type AgentEvent,
  type JsonObject,
  type JsonValue,
  parseJsonText,
} from "@portal-protocol/core/v1";
import { type AnyNode, parse, type SourceLocation } from "acorn";
import { STAGE_EVENT } from "./stage.ts";

/** What the host model writes when it asks for a creation. */
export type Brief = {
  /** The one thing it's about, in a sentence. */
  idea: string;
  /** What must be on screen for the idea to be true and recognisable. */
  onScreen: string[];
  /** How it should feel. */
  feel: string;
  /** What the person can do with it. */
  interaction: string;
  /** What to check in the final frame. */
  checklist: string[];
};

/** Why a version was made. */
export type Why = "make" | "fix" | "look" | "revise";

/** One version of a creation, as the log has it. */
export type Version = {
  v: number;
  why: Why;
  /** What was asked: for a revision, the change. */
  note: string;
  /** For a revision: the version it changed. */
  from: number | null;
  code: string;
};

/** The scene's report on one version (stage/runtime/creations.js). */
export type Report = {
  errors: string[];
  drawn: boolean;
  fps: number;
  /** Data URLs (WebP, or JPEG where the browser can't make WebP): at rest,
   * after the pointer drifted, after a tap. */
  frames: string[];
  said: string[];
  sent: string[];
};

/** A round with the maker, under way in the background (kitchen.ts), as
 * the log records it: `creation.start` for a make or a revise, then
 * `creation.status` for each fix or look round. */
export type JobRecord = {
  kind: Why;
  /** The version whose report it answers; 0 for a make or a revise. */
  forV: number;
  /** For a revise: the change, and the version it starts from. */
  change: string;
  from: number | null;
};

/** Everything the log says about one creation. */
export type Creation = {
  id: string;
  title: string;
  brief: Brief;
  versions: Version[];
  /** The version on stage, if one was shown. */
  shown: number | null;
  /** Whether a making (a make or a revise, and its rounds) is under way. */
  making: boolean;
  /** The version out with the scene to be checked; null when none is. */
  pending: number | null;
  /** The maker's round under way, when one is (and no version is out). */
  job: JobRecord | null;
  /** When the current making began, in ms. */
  started: number;
  /** Reports, by version. */
  reports: Map<number, Report>;
};

/** How many fix rounds (for errors) and look rounds a making may have, and
 * how long it may take. */
export const CAPS = { fixes: 4, looks: 1, ms: 900_000 } as const;

/** Under the protocol's 64 KiB per custom event, with room for the envelope. */
const CODE_EVENT_BYTES = 50_000;

/** The largest script a maker may write. */
export const MAX_CODE_BYTES = 400_000;

/** The value as a JSON object; anything else reads as an empty one. */
const obj = (v: JsonValue | undefined): JsonObject => (isRecord(v) ? v : {});
/** The value as a string; anything else reads as "". */
const str = (v: JsonValue | undefined): string => readString(v) ?? "";
/** The value as a list of strings. */
const strs = (v: JsonValue | undefined): string[] =>
  Array.isArray(v) ? v.flatMap((x) => readString(x) ?? []) : [];

/** A brief, read from untrusted JSON. */
export function readBrief(v: JsonValue | undefined): Brief {
  const b = obj(v);
  return {
    idea: str(b.idea),
    onScreen: strs(b.onScreen),
    feel: str(b.feel),
    interaction: str(b.interaction),
    checklist: strs(b.checklist),
  };
}

/** A brief as JSON, for an op. */
export const briefJson = (b: Brief): JsonObject => ({
  idea: b.idea,
  onScreen: b.onScreen,
  feel: b.feel,
  interaction: b.interaction,
  checklist: b.checklist,
});

const WHYS: readonly Why[] = ["make", "fix", "look", "revise"];
const readWhy = (v: JsonValue | undefined): Why =>
  WHYS.find((w) => w === v) ?? "make";

/** A report, read from untrusted JSON. */
export function readReport(v: JsonValue | undefined): Report {
  const r = obj(v);
  return {
    errors: strs(r.errors).slice(0, 30),
    drawn: r.drawn === true,
    fps: readNumber(r.fps) ?? 0,
    frames: strs(r.frames)
      .filter((f) => f.startsWith("data:image/"))
      .slice(0, 3),
    said: strs(r.said).slice(0, 10),
    sent: strs(r.sent).slice(0, 10),
  };
}

/** A creation the log has only just named. */
const blank = (id: string): Creation => ({
  id,
  title: id,
  brief: readBrief(undefined),
  versions: [],
  shown: null,
  making: false,
  pending: null,
  job: null,
  started: 0,
  reports: new Map(),
});

/** Every creation in the log, in the order they were first made, and the
 * one on stage. A `creation.clear` takes the stage down. */
export type Creations = { all: Map<string, Creation>; onStage: string | null };

/** The ops of each `stage` event in the log, in order. */
function* opsOf(history: readonly AgentEvent[]): Generator<JsonObject> {
  for (const event of history) {
    const p = event.payload;
    if (p.type !== "custom" || p.name !== STAGE_EVENT || event.commandId)
      continue;
    const list = obj(p.data).ops;
    if (Array.isArray(list)) for (const op of list) yield obj(op);
  }
}

/** The creations at the end of a log, and after `more` ops sent since
 * (this turn's, which the log doesn't have yet). */
export function creationsFromHistory(
  history: readonly AgentEvent[],
  more: readonly JsonObject[] = [],
): Creations {
  const all = new Map<string, Creation>();
  const parts = new Map<string, string[]>();
  let onStage: string | null = null;
  for (const op of [...opsOf(history), ...more]) {
    const id = str(op.id);
    switch (op.op) {
      case "creation.code": {
        const k = `${id}@${readNumber(op.v) ?? 0}`;
        const list = parts.get(k) ?? [];
        list[readNumber(op.part) ?? 0] = str(op.text);
        parts.set(k, list);
        break;
      }
      case "creation.start": {
        // A make or a revise begins: the maker writes in the background.
        const c = all.get(id) ?? blank(id);
        if (op.title !== undefined) c.title = str(op.title);
        if (isRecord(op.brief)) c.brief = readBrief(op.brief);
        c.started = readNumber(op.started) ?? 0;
        c.making = true;
        c.pending = null;
        c.job = {
          kind: op.kind === "revise" ? "revise" : "make",
          forV: 0,
          change: str(op.change),
          from: readNumber(op.from) ?? null,
        };
        all.set(id, c);
        break;
      }
      case "creation.status": {
        // A fix or look round on a version's report.
        const c = all.get(id);
        if (!c) break;
        c.pending = null;
        c.job = {
          kind: readWhy(op.kind),
          forV: readNumber(op.forV) ?? 0,
          change: "",
          from: null,
        };
        break;
      }
      case "creation.load": {
        const v = readNumber(op.v) ?? 0;
        const why = readWhy(op.why);
        const c: Creation = all.get(id) ?? blank(id);
        // Before v0.8 a making began with its first load.
        if ((why === "make" || why === "revise") && op.started !== undefined)
          c.started = readNumber(op.started) ?? 0;
        if (isRecord(op.brief)) c.brief = readBrief(op.brief);
        if (op.title !== undefined) c.title = str(op.title);
        c.making = true;
        c.job = null;
        c.versions.push({
          v,
          why,
          note: str(op.note),
          from: readNumber(op.from) ?? null,
          code: (parts.get(`${id}@${v}`) ?? []).join(""),
        });
        c.pending = v;
        all.set(id, c);
        break;
      }
      case "creation.example": {
        // Something made earlier (showcase.ts): on stage at once, no making.
        const v = readNumber(op.v) ?? 1;
        const c = all.get(id) ?? blank(id);
        if (op.title !== undefined) c.title = str(op.title);
        if (isRecord(op.brief)) c.brief = readBrief(op.brief);
        c.versions.push({
          v,
          why: "make",
          note: "made earlier",
          from: null,
          code: (parts.get(`${id}@${v}`) ?? []).join(""),
        });
        c.shown = v;
        c.making = false;
        c.pending = null;
        c.job = null;
        all.set(id, c);
        onStage = id;
        break;
      }
      case "creation.reveal": {
        const c = all.get(id);
        if (!c) break;
        c.shown = readNumber(op.v) ?? null;
        c.pending = null;
        c.making = false;
        c.job = null;
        onStage = id;
        break;
      }
      case "creation.drop": {
        const c = all.get(id);
        if (!c) break;
        c.pending = null;
        c.making = false;
        c.job = null;
        break;
      }
      case "creation.clear":
        onStage = null;
        break;
      default:
        break;
    }
  }
  for (const [id, c] of all)
    for (const [v, r] of reportsFromHistory(history, id)) c.reports.set(v, r);
  return { all, onStage };
}

/** One part of a report, as the scene sent it. */
export type ReportPart = {
  id: string;
  v: number;
  part: number;
  of: number;
  chunk: string;
};

/** A report part from a `creation.report` input, or null. */
export function readReportPart(data: JsonValue | undefined): ReportPart | null {
  const d = obj(data);
  const id = readString(d.id);
  const v = readNumber(d.v);
  const part = readNumber(d.part);
  const of = readNumber(d.of);
  const chunk = readString(d.chunk);
  if (
    !id ||
    v === undefined ||
    part === undefined ||
    !of ||
    chunk === undefined
  )
    return null;
  if (part < 0 || part >= of || of > 400) return null;
  return { id, v, part, of, chunk };
}

/** The scene's reports on one creation, by version, put back together from
 * the parts in the log. A report missing a part isn't there yet. */
export function reportsFromHistory(
  history: readonly AgentEvent[],
  id: string,
): Map<number, Report> {
  const parts = new Map<number, ReportPart[]>();
  for (const event of history) {
    const p = event.payload;
    if (p.type !== "echoCommand" || p.command.type !== "custom") continue;
    if (p.command.name !== "creation.report") continue;
    const part = readReportPart(p.command.data);
    if (!part || part.id !== id) continue;
    const list = parts.get(part.v) ?? [];
    // A later report on the same version (a reopened chat checks again) starts over.
    if (part.part === 0) list.length = 0;
    list[part.part] = part;
    parts.set(part.v, list);
  }
  const reports = new Map<number, Report>();
  for (const [v, list] of parts) {
    const of = list[0]?.of ?? 0;
    if (!of || list.length !== of) continue;
    if (list.some((p) => p === undefined || p.of !== of)) continue;
    const parsed = parseJsonText(list.map((p) => p.chunk).join(""));
    if (parsed !== undefined) reports.set(v, readReport(parsed));
  }
  return reports;
}

// ── The checks a script passes before it's stored ──

/** Names a creation may not use: the network, other windows, storage, eval.
 * The scene's CSP blocks them anyway; refusing them here gives the maker an
 * error it can fix. */
const FORBIDDEN = new Map([
  ["fetch", "there's no network"],
  ["XMLHttpRequest", "there's no network"],
  ["WebSocket", "there's no network"],
  ["EventSource", "there's no network"],
  ["Worker", "there are no workers"],
  ["SharedWorker", "there are no workers"],
  ["importScripts", "there are no workers"],
  ["eval", "eval isn't allowed"],
  ["Function", "new Function isn't allowed"],
  ["localStorage", "there's no storage"],
  ["sessionStorage", "there's no storage"],
  ["indexedDB", "there's no storage"],
]);
/** Properties of `window` a creation may not reach for. */
const FORBIDDEN_WINDOW = new Set(["parent", "top", "opener", "frames"]);

/** A script that passed, with loop guards added, or what's wrong with it. */
export type Prepared =
  | { ok: true; code: string }
  | { ok: false; errors: string[] };

/** What a field of an ESTree node holds: a node, a list of nodes, a
 * location, or a plain value. */
type Field =
  | AnyNode
  | readonly (AnyNode | null)[]
  | SourceLocation
  | RegExp
  | string
  | number
  | boolean
  | bigint
  | null
  | undefined;

/** Whether a node's field (or an item of one) holds a node. */
const isNode = (v: Field | AnyNode | null): v is AnyNode =>
  v instanceof Object && !Array.isArray(v) && "type" in v && "start" in v;

/** A node's children, in source order. */
function* children(node: AnyNode): Generator<AnyNode> {
  const fields: Field[] = Object.values(node);
  for (const value of fields) {
    if (Array.isArray(value)) {
      for (const v of value) if (isNode(v)) yield v;
    } else if (isNode(value)) yield value;
  }
}

/** The name of a plain identifier, or "". */
const nameOf = (n: AnyNode): string => (n.type === "Identifier" ? n.name : "");

/** Whether an identifier is a name in its own right: not `x.name` and not a
 * key in `{ name: … }`. */
function isReference(node: AnyNode, parent: AnyNode | null): boolean {
  if (parent?.type === "MemberExpression")
    return parent.property !== node || parent.computed;
  if (parent?.type === "Property")
    return parent.key !== node || parent.computed;
  return true;
}

/** What a node breaks, if anything. */
function refused(node: AnyNode, parent: AnyNode | null): string | null {
  if (node.type === "ImportExpression" || node.type === "ImportDeclaration")
    return "import isn't allowed; there are no files to load";
  if (node.type === "Identifier") {
    const why = FORBIDDEN.get(node.name);
    return why && isReference(node, parent) ? `${node.name}: ${why}` : null;
  }
  if (node.type === "MemberExpression" && !node.computed) {
    const target = nameOf(node.object);
    const prop = nameOf(node.property);
    if (
      (target === "window" || target === "globalThis") &&
      FORBIDDEN_WINDOW.has(prop)
    )
      return `${target}.${prop}: a creation stays in its own page`;
    if (target === "document" && prop === "cookie")
      return "document.cookie: there's no storage";
  }
  return null;
}

/** What a node asks of WebGL that the kit must give instead: a renderer
 * of its own, or a raw context. WebGL contexts are few, and the kit reuses
 * them (stage/runtime/kit.js). */
function ownsWebGL(node: AnyNode): string | null {
  if (
    node.type === "NewExpression" &&
    (nameOf(node.callee) === "WebGLRenderer" ||
      (node.callee.type === "MemberExpression" &&
        nameOf(node.callee.property) === "WebGLRenderer"))
  )
    return "new WebGLRenderer: use kit.stage(), which gives you a renderer (WebGL contexts are scarce, and the kit reuses them)";
  if (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    nameOf(node.callee.property) === "getContext" &&
    node.arguments[0]?.type === "Literal" &&
    /^(webgl|webgl2|experimental-webgl|webgpu)$/.test(
      String(node.arguments[0].value),
    )
  )
    return "a WebGL context of your own: use kit.stage() for 3D, or a 2D canvas";
  return null;
}

/** Whether a node is the call `Bob.creation(…)`. */
const startsCreation = (node: AnyNode): boolean =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  nameOf(node.callee.object) === "Bob" &&
  nameOf(node.callee.property) === "creation";

/**
 * Checks a creation's script and adds a loop guard to every loop: it must
 * parse, call `Bob.creation`, and keep off the network, storage, eval
 * and other windows. Line numbers don't change, so the scene's errors still
 * point at the maker's lines.
 */
export function prepare(code: string): Prepared {
  if (Buffer.byteLength(code) > MAX_CODE_BYTES)
    return {
      ok: false,
      errors: [
        `the script is over ${MAX_CODE_BYTES / 1000} KB; make it smaller`,
      ],
    };
  let ast: AnyNode;
  try {
    ast = parse(code, {
      ecmaVersion: "latest",
      sourceType: "script",
      locations: true,
    });
  } catch (e) {
    return {
      ok: false,
      errors: [`syntax: ${e instanceof Error ? e.message : String(e)}`],
    };
  }
  const errors: string[] = [];
  const edits: { at: number; insert: string }[] = [];
  let called = false;
  const walk = (node: AnyNode, parent: AnyNode | null) => {
    const why = refused(node, parent) ?? ownsWebGL(node);
    if (why) errors.push(`line ${node.loc?.start.line ?? 0}: ${why}`);
    if (startsCreation(node)) called = true;
    switch (node.type) {
      case "ForStatement":
      case "ForInStatement":
      case "ForOfStatement":
      case "WhileStatement":
      case "DoWhileStatement":
        if (node.body.type === "BlockStatement")
          edits.push({ at: node.body.start + 1, insert: "Bob.__lg();" });
        else {
          edits.push({ at: node.body.start, insert: "{Bob.__lg();" });
          edits.push({ at: node.body.end, insert: "}" });
        }
        break;
      default:
        break;
    }
    for (const child of children(node)) walk(child, node);
  };
  walk(ast, null);
  if (!called)
    errors.push(
      "the script never calls Bob.creation((kit, THREE) => { … }): that's how a creation starts",
    );
  if (errors.length)
    return { ok: false, errors: [...new Set(errors)].slice(0, 20) };
  // Apply from the end, so earlier offsets stay right.
  let out = code;
  for (const e of edits.sort((a, b) => b.at - a.at))
    out = out.slice(0, e.at) + e.insert + out.slice(e.at);
  return { ok: true, code: out };
}

// ── Ops ──

/** One scene op. */
export type Op = JsonObject & { op: string };

/** A script as `creation.code` ops, each small enough for one scene event. */
export function codeOps(id: string, v: number, code: string): Op[] {
  const pieces: string[] = [];
  let acc = "";
  const fits = (s: string) =>
    Buffer.byteLength(JSON.stringify(s)) <= CODE_EVENT_BYTES;
  for (let i = 0; i < code.length; i += 2000) {
    const piece = code.slice(i, i + 2000);
    if (acc && !fits(acc + piece)) {
      pieces.push(acc);
      acc = "";
    }
    acc += piece;
  }
  if (acc || !pieces.length) pieces.push(acc);
  return pieces.map((text, part) => ({
    op: "creation.code",
    id,
    v,
    part,
    of: pieces.length,
    text,
  }));
}

// ── Deciding ──

/** What to do once a version's report is in. */
export type Next =
  | { do: "fix"; errors: string[] }
  | { do: "look" }
  | { do: "reveal"; v: number }
  | { do: "drop"; why: string };

/** What's wrong with a version: its errors, or that nothing appeared. A
 * low frame rate isn't wrong, only worth a note (`notes`): it's measured
 * beside whatever is on stage, in whatever browser the person has. */
export function problems(r: Report): string[] {
  const list = [...r.errors];
  if (!r.drawn && !r.errors.length)
    list.push(
      "nothing appeared: no painted pixels on a canvas and no visible elements, five seconds after it started",
    );
  return list;
}

/** What's worth telling the maker about a version that works. */
export function notes(r: Report): string[] {
  return r.fps > 0 && r.fps < 12
    ? [
        `it ran at about ${r.fps} frames a second while checked; if that's your doing, do less work per frame`,
      ]
    : [];
}

/** The versions of the making under way (or the last one): from its last
 * make or revise. */
export function thisMaking(c: Creation): Version[] {
  for (let i = c.versions.length - 1; i >= 0; i--) {
    const why = c.versions[i]?.why;
    if (why === "make" || why === "revise") return c.versions.slice(i);
  }
  return c.versions;
}

/** How many rounds of each kind a making has had. */
export type Rounds = { fixes: number; looks: number };

/** How many rounds of each kind this making has had. */
export function roundsSoFar(c: Creation): Rounds {
  const vs = thisMaking(c);
  return {
    fixes: vs.filter((v) => v.why === "fix").length,
    looks: vs.filter((v) => v.why === "look").length,
  };
}

/** The newest version of this making that ran cleanly, other than `but`. */
export function bestClean(c: Creation, but: number): number | null {
  const vs = thisMaking(c).filter((v) => v.v !== but);
  for (let i = vs.length - 1; i >= 0; i--) {
    const ver = vs[i];
    const r = ver ? c.reports.get(ver.v) : undefined;
    if (ver && r && !problems(r).length) return ver.v;
  }
  return null;
}

/**
 * What to do with version `v`'s report. The bar is good and correct, not
 * perfect: errors get fix rounds (up to the cap); a clean run gets one look
 * at most, and then it's shown. At the cap, the best version that ran
 * cleanly is shown; only a making where nothing ever ran is dropped.
 */
export function decide(
  c: Creation,
  v: number,
  r: Report,
  opts: { elapsed: number; canLook: boolean },
): Next {
  const wrong = problems(r);
  const { fixes, looks } = roundsSoFar(c);
  if (wrong.length) {
    if (fixes < CAPS.fixes && opts.elapsed < CAPS.ms)
      return { do: "fix", errors: wrong };
    const clean = bestClean(c, v);
    return clean !== null
      ? { do: "reveal", v: clean }
      : { do: "drop", why: wrong[0] ?? "it didn't work" };
  }
  if (looks >= CAPS.looks || !opts.canLook || !r.frames.length)
    return { do: "reveal", v };
  return { do: "look" };
}
