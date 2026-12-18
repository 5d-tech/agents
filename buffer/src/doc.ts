// A buffer's text as an authority in CodeMirror's collab protocol: the
// text, its version (the number of changes so far), and the most recent
// changes, which a scene that is a few versions behind rebases on. A change
// made at an old version is refused; the scene catches up and sends it
// again. Each function returns the change sets it applied, so the buffer's
// spans can move with them (buffers.ts).

import { ChangeSet, Text } from "@codemirror/state";
import { type Static, Type } from "typebox";

/** A change set as `ChangeSet.toJSON()` writes it: a kept length, or a
 * deleted length followed by inserted lines. */
export const ChangesJson = Type.Array(
  Type.Union([
    Type.Integer({ minimum: 0 }),
    Type.Array(Type.Union([Type.Integer({ minimum: 0 }), Type.String()])),
  ]),
);
export type ChangesJson = Static<typeof ChangesJson>;

/** One change, and who made it: a scene's CodeMirror client id, or
 * "agent". */
export const Update = Type.Object({
  clientID: Type.String(),
  changes: ChangesJson,
});
export type Update = Static<typeof Update>;

export const Doc = Type.Object({
  text: Type.String(),
  /** The number of changes since the buffer was made. */
  version: Type.Integer({ minimum: 0 }),
  /** The last changes, oldest first: `updates[i]` made version
   * `version - updates.length + i + 1`. */
  updates: Type.Array(Update),
});
export type Doc = Static<typeof Doc>;

/** A range of the text: offsets, `to` not included. */
export type Span = { from: number; to: number };

/** The client id of the model's own changes: the scene highlights them. */
export const AGENT = "agent";
/** The client id of a script's changes: drawn without a highlight. */
export const SCRIPT = "script";

/** How many changes the buffer keeps for scenes that are behind. */
const KEEP_UPDATES = 200;
/** The largest table `lineDiff` builds: changed lines before × after. */
const MAX_DIFF_CELLS = 4_000_000;

/** Cached CodeMirror Text tree per Doc so repeated edits avoid re-splitting. */
const textCache = new WeakMap<Doc, { source: string; text: Text }>();

/** Active synchronous batch: composes consecutive same-client edits into one
 * collab update so a 50-op mode render emits a single version bump. */
let activeBatch: Map<Doc, { clientID: string; changes: ChangeSet }> | undefined;

function docText(doc: Doc): Text {
  const cached = textCache.get(doc);
  if (cached !== undefined && cached.source === doc.text) return cached.text;
  const text = Text.of(doc.text.split("\n"));
  textCache.set(doc, { source: doc.text, text });
  return text;
}

/** Runs `fn` while composing consecutive edits with the same `clientID` on
 * each `Doc` into a single collab `Update`. */
export function batchDocChanges<T>(fn: () => T): T {
  if (activeBatch !== undefined) return fn();
  activeBatch = new Map();
  try {
    return fn();
  } finally {
    activeBatch = undefined;
  }
}

/** Closes any open batch entry for `doc` (or all docs) so a subsequent edit
 * starts a new version instead of mutating an update already published. */
export function flushDocBatch(doc?: Doc): void {
  if (doc === undefined) activeBatch?.clear();
  else activeBatch?.delete(doc);
}

export function emptyDoc(text = ""): Doc {
  return { text, version: 0, updates: [] };
}

/** Applies changes a scene made at `version`, and returns them. Undefined,
 * and nothing changed, when `version` is not the current one (the scene
 * must catch up first). Throws when a change does not fit the text. */
export function pushUpdates(
  doc: Doc,
  version: number,
  updates: Update[],
): ChangeSet[] | undefined {
  if (version !== doc.version) return undefined;
  let text = docText(doc);
  const sets: ChangeSet[] = [];
  for (const update of updates) {
    const changes = ChangeSet.fromJSON(update.changes);
    if (changes.length !== text.length)
      throw new Error(
        `a change for a text of ${changes.length} characters, not ${text.length}`,
      );
    text = changes.apply(text);
    sets.push(changes);
  }
  activeBatch?.delete(doc);
  commit(doc, text, updates);
  return sets;
}

/** Replaces `[from, to)` with `insert` as `clientID` (the model or a
 * script): one change, which it returns. */
export function agentChange(
  doc: Doc,
  from: number,
  to: number,
  insert: string,
  clientID = AGENT,
): ChangeSet {
  if (from < 0 || to < from || to > doc.text.length)
    throw new Error(
      `[${from}, ${to}) is outside the buffer (0 to ${doc.text.length})`,
    );
  const text = docText(doc);
  const changes = ChangeSet.of({ from, to, insert }, text.length);
  const next = changes.apply(text);
  const entry = activeBatch?.get(doc);
  if (
    entry !== undefined &&
    entry.clientID === clientID &&
    doc.updates.length > 0
  ) {
    const composed = entry.changes.compose(changes);
    entry.changes = composed;
    const str = next.toString();
    doc.text = str;
    textCache.set(doc, { source: str, text: next });
    doc.updates[doc.updates.length - 1] = {
      clientID,
      changes: composed.toJSON(),
    };
    return changes;
  }
  const json: ChangesJson = changes.toJSON();
  commit(doc, next, [{ clientID, changes: json }]);
  activeBatch?.set(doc, { clientID, changes });
  return changes;
}

function commit(doc: Doc, text: Text, updates: Update[]): void {
  const str = text.toString();
  doc.text = str;
  textCache.set(doc, { source: str, text });
  doc.version += updates.length;
  doc.updates = [...doc.updates, ...updates].slice(-KEEP_UPDATES);
}

/** Where `find` is in `text`, when it is there exactly once. Otherwise an
 * error the model can act on. */
export function findOnce(text: string, find: string): Span {
  if (find === "") throw new Error("`find` is empty");
  const at = text.indexOf(find);
  if (at === -1)
    throw new Error(
      "`find` is not in the buffer: it may have changed. Read the buffer again and copy the text exactly.",
    );
  if (text.indexOf(find, at + 1) !== -1)
    throw new Error(
      "`find` is in the buffer more than once: include more of the text around it.",
    );
  return { from: at, to: at + find.length };
}

/** The paragraph around `pos`: the lines between the blank lines on either
 * side of it. */
export function paragraphAt(text: string, pos: number): Span {
  const lines = text.split("\n");
  const blank = (at: number) => (lines[at] ?? "").trim() === "";
  const line = lineOf(text, pos) - 1;
  let first = line;
  while (first > 0 && !blank(first - 1)) first--;
  let last = line;
  while (last < lines.length - 1 && !blank(last + 1)) last++;
  const from = lines.slice(0, first).reduce((n, l) => n + l.length + 1, 0);
  const to = from + lines.slice(first, last + 1).join("\n").length;
  return { from, to };
}

/** The 1-based line that offset `pos` is on. */
export function lineOf(text: string, pos: number): number {
  return text.slice(0, pos).split("\n").length;
}

/** What changed between two texts, as hunks of whole lines a model can
 * read: each hunk's first line in `after`, the lines it took out and the
 * lines it put in. Empty when nothing changed. */
export function lineDiff(before: string, after: string): Hunk[] {
  if (before === after) return [];
  const a = before.split("\n");
  const b = after.split("\n");
  // The common start and end need no table.
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  const x = a.slice(head, a.length - tail);
  const y = b.slice(head, b.length - tail);
  // Too much changed for the table: one hunk of all of it.
  if (x.length * y.length > MAX_DIFF_CELLS)
    return [{ line: head + 1, removed: x, added: y }];
  // The longest common subsequence of what is left, by lines: `lcs(i, j)`
  // is its length for x[i..] and y[j..].
  const width = y.length + 1;
  const table = new Uint32Array((x.length + 1) * width);
  const lcs = (i: number, j: number) => table[i * width + j] ?? 0;
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--)
      table[i * width + j] =
        x[i] === y[j]
          ? lcs(i + 1, j + 1) + 1
          : Math.max(lcs(i + 1, j), lcs(i, j + 1));
  const hunks: Hunk[] = [];
  let open: Hunk | undefined;
  const hunk = (j: number): Hunk => {
    open ??= { line: head + j + 1, removed: [], added: [] };
    return open;
  };
  let i = 0;
  let j = 0;
  while (i < x.length || j < y.length) {
    const left = x[i];
    const right = y[j];
    if (left !== undefined && right !== undefined && left === right) {
      if (open) hunks.push(open);
      open = undefined;
      i++;
      j++;
    } else if (
      right !== undefined &&
      (left === undefined || lcs(i, j + 1) >= lcs(i + 1, j))
    ) {
      hunk(j).added.push(right);
      j++;
    } else if (left !== undefined) {
      hunk(j).removed.push(left);
      i++;
    }
  }
  if (open) hunks.push(open);
  return hunks;
}

/** Lines that changed: where, in the new text, and which. */
type Hunk = { line: number; removed: string[]; added: string[] };

/** A diff as the model reads it. */
export function diffText(before: string, after: string): string {
  return lineDiff(before, after)
    .map((hunk) =>
      [
        `At line ${hunk.line}:`,
        ...hunk.removed.map((line) => `- ${line}`),
        ...hunk.added.map((line) => `+ ${line}`),
      ].join("\n"),
    )
    .join("\n\n");
}
