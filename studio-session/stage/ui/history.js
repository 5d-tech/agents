// Undo and redo for the beat: the person's hand edits and the artist's changes
// alike. A step is one debounced hand-edit batch or one batch of the artist's
// ops. Each step keeps the beat before and after; undo and redo send the ops
// that turn the current beat into one of them (Beat.diffBeats) through S.edit,
// so they are saved in the log like any edit, marked (`by` ends ":undo" or
// ":redo") so a replay can tell them from new edits.
// After a reload the history is rebuilt from the replayed log (scene.js passes
// each replayed batch to `replayed`), so undo goes on where it left off.
// While the artist works on a turn, undo and redo wait: the artist's next
// change would land on a beat it hasn't seen yet. The artist's own going
// back (list_versions / restore_version) is one more step, undoable here.
(() => {
  const S = window.S;
  const CAP = 100;
  const past = [];
  let future = [];
  let open = null; // the hand-edit step still collecting edits

  /** The artist is mid-turn (ui/working.js keeps this). */
  const busy = () => !!S.artistWorking;
  const trackOf = (beat, id) => beat.tracks.find((t) => t.id === id);
  const nameIn = (id, ...beats) =>
    beats.map((b) => trackOf(b, id)?.name).find(Boolean) || "a track";

  // One phrase for what an op did ("moved a note in Keys").
  function phrase(op, before, after) {
    const name = nameIn(op.id, before, after);
    switch (op.op) {
      case "addTrack":
        return `added ${op.track.name}`;
      case "removeTrack":
        return `removed ${nameIn(op.id, before)}`;
      case "updateTrack":
        if (op.mute !== undefined)
          return `${op.mute ? "muted" : "unmuted"} ${name}`;
        if (op.solo !== undefined)
          return `${op.solo ? "soloed" : "unsoloed"} ${name}`;
        if (op.sound !== undefined) return `changed the sound of ${name}`;
        return `renamed ${nameIn(op.id, before)}`;
      case "moveTrack":
        return `moved ${name}`;
      case "setHit": {
        const had = trackOf(before, op.id)?.hits.some((h) => h.at === op.at);
        return op.vel <= 0
          ? `removed a hit in ${name}`
          : had
            ? `changed a hit in ${name}`
            : `added a hit in ${name}`;
      }
      case "setHits":
        return `edited the hits in ${name}`;
      case "setNotes": {
        const was = trackOf(before, op.id)?.notes.length ?? 0;
        return op.notes.length > was
          ? `added a note in ${name}`
          : op.notes.length < was
            ? `removed a note in ${name}`
            : `moved a note in ${name}`;
      }
      case "setLever":
        return `turned ${S.LEVER_LABEL[op.kind] || op.kind} on ${name}`;
      case "removeLever":
        return `removed ${S.LEVER_LABEL[op.kind] || op.kind} from ${name}`;
      case "setTransport": {
        if (op.tempo !== undefined) return `set the tempo to ${op.tempo}`;
        if (op.bars !== undefined) return `set the song to ${op.bars} bars`;
        if (op.metronome !== undefined)
          return `turned the click ${op.metronome ? "on" : "off"}`;
        if (op.root !== undefined || op.scale !== undefined)
          return "changed the key";
        return "changed the swing";
      }
      case "setTheme":
        return "changed the look";
      case "setPersona":
        return "changed the artist";
      default:
        return "changed the beat";
    }
  }
  // A step's name: the first change, and how many others.
  function describe(ops, before, after, subject) {
    const list = ops;
    const first = phrase(list[0], before, after);
    const others = new Set(
      list
        .slice(1)
        .map((o) => phrase(o, before, after))
        .filter((p) => p !== first),
    ).size;
    return `${subject ? `${subject} ` : ""}${first}${others ? ` and ${others} more` : ""}`;
  }

  function push(step) {
    past.push(step);
    if (past.length > CAP) past.shift();
    future = [];
  }

  S.history = {
    // The person's edits, applied: they gather into one step until the pause that sends them.
    hand(before, ops) {
      if (!ops.length) return;
      if (!open) {
        open = { before, ops: [], after: before, label: "" };
        push(open);
      }
      future = [];
      open.ops.push(...ops);
      open.after = S.beat;
      open.label = describe(open.ops, open.before, open.after, "");
      S.syncTransport?.();
    },
    close() {
      open = null;
    },
    // The artist's ops, applied: one step per batch.
    harness(before, ops) {
      open = null;
      if (!ops.length) return;
      const who = S.beat.persona?.name || "Studio Session";
      const back = String(ops[0].by ?? "").match(/^restore:(\d+)$/);
      push({
        before,
        after: S.beat,
        label: back
          ? `${who} went back to version ${back[1]}`
          : describe(ops, before, S.beat, who),
      });
    },
    // A batch from the replayed log, applied: the person's edits (marked by
    // a scene) rebuild their steps, and their undos and redos move along the
    // history as they did live.
    replayed(before, ops) {
      if (!ops.length) return;
      const tags = ops.map((o) => String(o.by ?? ""));
      const mark = (end) => tags.every((t) => t.endsWith(end));
      if (mark(":undo") && past.length) {
        future.push(past.pop());
        return;
      }
      if (mark(":redo") && future.length) {
        past.push(future.pop());
        return;
      }
      if (tags.every((t) => /^[0-9a-z]+:\d+/.test(t))) {
        push({
          before,
          after: S.beat,
          label: describe(ops, before, S.beat, ""),
        });
        return;
      }
      S.history.harness(before, ops);
    },
    canUndo: () => past.length > 0 && !busy(),
    canRedo: () => future.length > 0 && !busy(),
    busy,
    undoLabel: () => past[past.length - 1]?.label,
    redoLabel: () => future[future.length - 1]?.label,
    undo() {
      if (busy()) return;
      S.flushEdits?.();
      open = null;
      const step = past.pop();
      if (!step) return;
      future.push(step);
      // Sent at once, alone, so its batch in the log is all undo.
      S.edit(window.Beat.diffBeats(S.beat, step.before), {
        history: false,
        mark: "undo",
      });
      S.flushEdits?.();
      S.syncTransport?.();
    },
    redo() {
      if (busy()) return;
      S.flushEdits?.();
      open = null;
      const step = future.pop();
      if (!step) return;
      past.push(step);
      S.edit(window.Beat.diffBeats(S.beat, step.after), {
        history: false,
        mark: "redo",
      });
      S.flushEdits?.();
      S.syncTransport?.();
    },
  };

  // Cmd/Ctrl+Z undoes, Shift+Cmd/Ctrl+Z and Ctrl+Y redo, unless the person is typing.
  document.addEventListener("keydown", (e) => {
    const el = document.activeElement;
    if (el?.matches('textarea, select, input:not([type="range"])')) return;
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    if (key === "z") S.history[e.shiftKey ? "redo" : "undo"]();
    else if (key === "y" && e.ctrlKey) S.history.redo();
    else return;
    e.preventDefault();
  });
})();
