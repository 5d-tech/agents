// The two editors that open under a track: a step grid for drums and a piano
// roll for melodic parts. Each returns an element; the timeline puts it under
// the row. They edit through S.edit, so a hand edit is one op or one part.
// Both show a ghost where a click will land, a one-line help strip, and a
// playhead that follows playback.
(() => {
  const S = window.S;
  const h = S.h;
  const STEPS = 16;
  const track = (id) => S.beat.tracks.find((t) => t.id === id);

  // Turns a pointer position over `el` into a fractional cell position.
  const cellAt = (el, e, cols, rows) => {
    const r = el.getBoundingClientRect();
    return {
      x: Math.min(
        cols - 1,
        Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * cols)),
      ),
      y: Math.min(
        rows - 1,
        Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * rows)),
      ),
    };
  };

  // The strip of bar numbers above an editor's grid.
  const barStrip = (bars) =>
    h(
      "div",
      { class: "ed-bars" },
      Array.from({ length: bars }, (_, i) =>
        h("span", { text: String(i + 1) }),
      ),
    );

  // ── Shared: playhead, first-open note, help strip ──
  // The song step playing now. The timeline calls these hooks on every step.
  const playheads = new Set(); // { el, scroller, offset (px before the grid), cell }
  S.stepHooks = S.stepHooks || [];
  const cellPx = () =>
    parseFloat(
      getComputedStyle(document.querySelector("#arrange")).getPropertyValue(
        "--cell",
      ),
    ) || 22;
  function placePlayhead(p, step) {
    if (!p.el.isConnected) return playheads.delete(p);
    p.el.hidden = false;
    p.el.style.setProperty("--step", step);
    // Follow it, a page at a time, unless the person is dragging or has
    // scrolled the editor themselves.
    if (S.holding || S.free.has("editor")) return;
    const x = p.offset + step * cellPx();
    const sc = p.scroller;
    if (x < sc.scrollLeft + p.offset || x > sc.scrollLeft + sc.clientWidth - 24)
      sc.scrollLeft = Math.max(0, x - p.offset - 2 * cellPx());
  }
  S.stepHooks.push((step) => {
    S.lastStep = step;
    S.lastStepAt = performance.now();
    for (const p of playheads) placePlayhead(p, step);
  });
  // No step for a moment means playback stopped: hide the editor playheads.
  setInterval(() => {
    for (const p of playheads) if (!p.el.isConnected) playheads.delete(p);
    if (performance.now() - (S.lastStepAt || 0) > 250)
      for (const p of playheads) p.el.hidden = true;
  }, 200);
  // A playhead for one editor's stage; `offset` is the width of what precedes the grid.
  function addPlayhead(scroller, offset) {
    const el = h("div", { class: "ed-playhead", hidden: true });
    const p = { el, scroller, offset };
    playheads.add(p);
    S.onSideScroll(scroller, () => S.free.add("editor"));
    if (performance.now() - (S.lastStepAt || 0) < 250)
      queueMicrotask(() => placePlayhead(p, S.lastStep));
    return el;
  }

  // The first time a kind of editor opens in this chat, its tips start
  // (tips.js), and the harness logs it without a model turn. Replayed inputs
  // fill the set, so a reload or a riff remembers.
  S.openedKinds = new Set();
  S.eventHooks.push((p) => {
    const c = p.type === "echoCommand" ? p.command : null;
    if (c?.type === "custom" && c.name === "editor.opened" && c.data?.kind)
      S.openedKinds.add(c.data.kind);
  });
  S.noteOpened = (t) => {
    const kind = t.kind === "drums" ? "step grid" : "piano roll";
    if (S.openedKinds.has(kind)) return;
    S.openedKinds.add(kind);
    S.send("editor.opened", { track: t.id, kind });
    requestAnimationFrame(() => S.startTips?.(kind));
  };
  const did = (kind, action) => S.editorDid?.(kind, action);

  // One line, always visible, never clipped (it wraps). Extra controls (the
  // phone's piano-roll range buttons) sit at its end.
  const help = (text, ...extra) =>
    extra.length
      ? h("div", { class: "ed-help" }, h("span", { text }), ...extra)
      : h("div", { class: "ed-help", text });

  // ── A phone's editor head ── the editor covers the studio there, so it
  // carries Play, Undo and Redo itself, and Done to close it (phone.js keeps
  // their state with the transport's).
  const LONG_PRESS_MS = 450;
  /** How far a finger may drift (px) and still be a press, not a drag. */
  const PRESS_SLOP = 8;
  function phoneSide(t0, kind) {
    const iconOf = (sel) => document.querySelector(sel).innerHTML;
    const btn = (cls, label, from, onclick) => {
      const b = h("button", {
        type: "button",
        class: `ph-btn ${cls}`,
        title: label,
        "aria-label": label,
        onclick,
      });
      b.innerHTML = iconOf(from);
      return b;
    };
    const H = S.history;
    const play = btn("play ph-play", "Play", "#play", () =>
      document.querySelector("#play").click(),
    );
    play.classList.toggle("on", S.engine().isPlaying());
    const undo = btn("ph-undo", "Undo", "#undo", () => H?.undo());
    const redo = btn("ph-redo", "Redo", "#redo", () => H?.redo());
    undo.disabled = !H?.canUndo();
    redo.disabled = !H?.canRedo();
    return h(
      "div",
      { class: "ed-side" },
      play,
      h(
        "div",
        { class: "ph-title" },
        h("b", { text: t0.name }),
        h("span", { class: "hint", text: kind }),
      ),
      undo,
      redo,
      h("button", {
        type: "button",
        class: "ph-done",
        text: "Done",
        onclick: () => {
          S.open = null;
          S.render();
        },
      }),
    );
  }

  // ── Step grid ──
  // Shift- or alt-click on a hit steps it through these.
  const HIT_STATES = [
    { vel: 0.8 },
    { vel: 1 },
    { vel: 0.4 },
    { vel: 0.8, roll: 2 },
    { vel: 0.8, roll: 3 },
    { vel: 0.8, roll: 4 },
  ];
  const stateOf = (hit) =>
    HIT_STATES.findIndex(
      (s) => s.vel === hit.vel && (s.roll || 0) === (hit.roll || 0),
    );
  /** Steps a hit to the next of HIT_STATES (shift-click, or a long press). */
  function cycleHit(id, t, hit) {
    const s = HIT_STATES[(stateOf(hit) + 1) % HIT_STATES.length];
    const edit = { op: "setHit", id, at: hit.at, vel: s.vel };
    if (s.roll) edit.roll = s.roll;
    S.edit([edit]);
    S.audition(t.sound);
  }

  S.gridEditor = (t0) => {
    const id = t0.id;
    const bars = S.beat.bars;
    const n = bars * STEPS;
    const steps = h("div", { class: "steps", style: { "--n": n } });
    const ghost = h("div", { class: "ghost-cell", hidden: true });
    const stage = h("div", { class: "ed-stage" }, steps, ghost);
    const scroller = h(
      "div",
      { class: "ed-scroll" },
      h("div", { class: "ed-inner" }, h("div", {}, barStrip(bars), stage)),
    );
    stage.append(addPlayhead(scroller, 0));

    const draw = () => {
      const t = track(id);
      if (!t) return;
      const by = new Map(t.hits.map((x) => [x.at, x]));
      steps.replaceChildren(
        ...Array.from({ length: n }, (_, i) => {
          const hit = by.get(i);
          return h("div", {
            class: `cell${hit ? " on" : ""}${i % 4 === 0 ? " beat" : ""}${i % STEPS === 0 ? " bar" : ""}`,
            "data-roll": hit?.roll,
            style: hit ? { "--v": hit.vel } : {},
          });
        }),
      );
    };
    draw();

    let last = -1;
    let mode = "on";
    const paint = (i) => {
      const t = track(id);
      const has = t.hits.some((x) => x.at === i);
      if (mode === "on" && !has) {
        S.edit([{ op: "setHit", id, at: i, vel: 0.8 }]);
        S.audition(t.sound);
        did("step grid", "add");
      } else if (mode === "off" && has) {
        S.edit([{ op: "setHit", id, at: i, vel: 0 }]);
        did("step grid", "remove");
      } else return;
      draw();
    };
    steps.addEventListener("pointermove", (e) => {
      const i = cellAt(steps, e, n, 1).x;
      ghost.hidden = e.buttons !== 0;
      ghost.style.setProperty("--x", i);
    });
    steps.addEventListener("pointerleave", () => (ghost.hidden = true));
    // The finger editing now: a second finger is ignored, so a pinch never
    // runs two edits at once. Each gesture's listeners answer only to its
    // own pointer.
    let active = null;
    steps.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.pointerType === "touch" && active !== null) return;
      e.preventDefault();
      ghost.hidden = true;
      const i = cellAt(steps, e, n, 1).x;
      const t = track(id);
      const hit = t.hits.find((x) => x.at === i);
      if ((e.shiftKey || e.altKey) && hit) {
        // Strength and rolls: normal, hard, soft, then 2x, 3x, 4x.
        cycleHit(id, t, hit);
        draw();
        did("step grid", "shape");
        return;
      }
      S.hold();
      const me = e.pointerId;
      if (e.pointerType === "touch") active = me;
      mode = hit ? "off" : "on";
      last = i;
      // A finger on a hit waits to see what it is: held still, it shapes the
      // hit (a phone has no shift-click); lifted, it takes the hit out; moved,
      // it takes out every hit it crosses. Anything else acts at once.
      let press = null;
      if (S.phone && e.pointerType === "touch" && hit) {
        const x0 = e.clientX;
        const y0 = e.clientY;
        press = {
          far: (ev) =>
            Math.hypot(ev.clientX - x0, ev.clientY - y0) > PRESS_SLOP,
          timer: setTimeout(() => {
            press = null;
            up();
            cycleHit(id, t, hit);
            draw();
            did("step grid", "shape");
          }, LONG_PRESS_MS),
        };
      } else paint(i);
      const move = (ev) => {
        if (ev.pointerId !== me) return;
        if (press) {
          if (!press.far(ev)) return;
          clearTimeout(press.timer);
          press = null;
          paint(i);
        }
        const j = cellAt(steps, ev, n, 1).x;
        // Fill in the cells a fast drag skipped.
        for (let k = last; k !== j; ) {
          k += j > k ? 1 : -1;
          paint(k);
        }
        last = j;
      };
      const up = (ev) => {
        if (ev && ev.pointerId !== me) return;
        if (active === me) active = null;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        // A tap on a hit, lifted before the long press: take it out.
        if (press) {
          clearTimeout(press.timer);
          press = null;
          if (ev?.type === "pointerup") paint(i);
        }
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    });

    return h(
      "div",
      { class: "editor", style: { "--c": S.trackColor(t0) } },
      S.phone
        ? phoneSide(t0, "Step grid")
        : h(
            "div",
            { class: "ed-side" },
            h("b", { text: t0.name }),
            h("span", { class: "hint", text: "Step grid" }),
          ),
      h(
        "div",
        { class: "ed-main" },
        help(
          S.phone
            ? "Tap or drag to place hits · tap a hit to take it out · hold a hit to make it harder, softer or a roll · swipe the bar numbers to move along"
            : "Click or drag to place hits · Shift-click a hit to make it harder, softer or a roll",
        ),
        scroller,
      ),
    );
  };

  // ── Piano roll ──
  S.rollLo = S.rollLo || {};
  S.lastLen = S.lastLen || 4;
  S.sel = S.sel || {}; // the selected note of each track: { p, at }
  const KEYS_W = 48; // the piano keys' width, matches .keys in studio.css

  // The lowest pitch shown, from the part itself or, for an empty one, its sound.
  const startLo = (t) => {
    if (t.notes.length)
      return Math.max(0, Math.min(...t.notes.map((x) => x.p)) - 3);
    if (/^synth:(808|sub|bass)$/.test(t.sound)) return 29;
    if (/^synth:(lead|bell|pluck)$/.test(t.sound)) return 60;
    return 48;
  };
  // A note length the way a musician says it.
  const lenLabel = (len) =>
    len === 16
      ? "1 bar"
      : len === 1
        ? "1/16"
        : len === 2
          ? "1/8"
          : len === 3
            ? "3/16"
            : len % 4 === 0
              ? `${len / 4} beats`
              : `${len} steps`;

  let activeKey = null; // the open piano roll's key handler (one at a time)
  document.addEventListener("keydown", (e) => activeKey?.(e));

  S.rollEditor = (t0) => {
    const id = t0.id;
    const bars = S.beat.bars;
    const n = bars * STEPS;
    if (S.rollLo[id] === undefined) S.rollLo[id] = startLo(t0);
    // Always show every note, and at least two octaves.
    const span = () => {
      const t = track(id);
      const lo = S.rollLo[id];
      const top = t.notes.length ? Math.max(...t.notes.map((x) => x.p)) : 0;
      const bottom = t.notes.length
        ? Math.min(...t.notes.map((x) => x.p))
        : 127;
      const low = Math.max(0, Math.min(lo, bottom));
      return { lo: low, rows: Math.max(24, top - low + 3) };
    };

    const keys = h("div", { class: "keys" });
    const grid = h("div", { class: "roll-grid", style: { "--n": n } });
    const ghost = h("div", { class: "ghost-note", hidden: true });
    const readout = h("div", { class: "readout", hidden: true });
    const stage = h("div", { class: "ed-stage" }, grid, ghost, readout);
    const scroller = h(
      "div",
      { class: "ed-scroll" },
      h(
        "div",
        { class: "ed-inner" },
        keys,
        h("div", {}, barStrip(bars), stage),
      ),
    );
    stage.append(addPlayhead(scroller, KEYS_W));
    let draft = null; // notes being dragged, committed on pointer up
    let dragK = -1; // the dragged note's index in the draft
    const isSel = (x) =>
      S.sel[id] && S.sel[id].p === x.p && S.sel[id].at === x.at;

    const draw = () => {
      const t = track(id);
      if (!t) return;
      const { lo, rows } = span();
      const hi = lo + rows - 1;
      const inKey = new Set(S.scaleClasses());
      const tonic = S.NOTE_NAMES.indexOf(S.beat.root);
      grid.style.setProperty("--rows", rows);
      keys.style.setProperty("--rows", rows);
      const lines = Array.from({ length: rows }, (_, r) => {
        const p = hi - r;
        return {
          p,
          cls: `${S.isBlack(p) ? "blk" : ""} ${inKey.has(p % 12) ? "in" : ""} ${p % 12 === tonic ? "tonic" : ""}`,
        };
      });
      keys.replaceChildren(
        ...lines.map(({ p, cls }) =>
          h("div", {
            class: `key ${cls}`,
            text: p % 12 === 0 || rows <= 36 ? S.noteName(p) : "",
          }),
        ),
      );
      const notes = draft || t.notes;
      grid.replaceChildren(
        ...lines.map(({ cls }) => h("div", { class: `lane-row ${cls}` })),
        ...notes.map((x, k) =>
          h(
            "div",
            {
              class: `note${draft ? (k === dragK ? " sel" : "") : isSel(x) ? " sel" : ""}`,
              "data-k": k,
              title: `${S.noteName(x.p)}, ${lenLabel(x.len)}`,
              style: {
                "--x": x.at,
                "--w": x.len,
                "--y": hi - x.p,
                opacity: 0.55 + 0.45 * x.vel,
              },
            },
            h("i", { class: "grip" }),
          ),
        ),
      );
    };
    draw();

    const select = (x) => {
      S.sel[id] = x ? { p: x.p, at: x.at } : null;
    };
    const remove = (k) => {
      const t = track(id);
      select(null);
      S.edit([
        { op: "setNotes", id, notes: t.notes.filter((_, j) => j !== k) },
      ]);
      draw();
      did("piano roll", "delete");
    };
    // Right-click or double-click deletes; on a phone, a long press does
    // (below), and a double tap or a browser's long-press menu does nothing.
    grid.addEventListener("contextmenu", (e) => {
      const el = e.target.closest(".note");
      if (!el) return;
      e.preventDefault();
      if (!S.phone) remove(Number(el.dataset.k));
    });
    grid.addEventListener("dblclick", (e) => {
      const el = e.target.closest(".note");
      if (el && !S.phone) remove(Number(el.dataset.k));
    });

    // A ghost note where a click would add one.
    grid.addEventListener("pointermove", (e) => {
      if (e.buttons !== 0) return;
      const over = e.target.closest(".note");
      ghost.hidden = Boolean(over);
      if (over) return;
      const c = cellAt(grid, e, n, span().rows);
      ghost.style.setProperty("--x", c.x);
      ghost.style.setProperty("--y", c.y);
      ghost.style.setProperty("--w", Math.min(S.lastLen, n - c.x));
    });
    grid.addEventListener("pointerleave", () => (ghost.hidden = true));

    // preventDefault below also stops the click from moving keyboard focus
    // into the scene, so Delete and the arrows would go to Agency's
    // composer: the grid takes focus itself.
    grid.tabIndex = -1;
    let active = null; // the finger editing now (see the step grid)
    grid.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.pointerType === "touch" && active !== null) return;
      e.preventDefault();
      grid.focus({ preventScroll: true });
      ghost.hidden = true;
      const t = track(id);
      const { lo, rows } = span();
      const hi = lo + rows - 1;
      const start = cellAt(grid, e, n, rows);
      const el = e.target.closest(".note");
      draft = t.notes.map((x) => ({ ...x }));
      let how;
      if (el) {
        dragK = Number(el.dataset.k);
        how = e.target.closest(".grip") ? "resize" : "move";
      } else {
        draft.push({
          p: hi - start.y,
          at: start.x,
          len: Math.min(S.lastLen, n - start.x),
          vel: 0.8,
        });
        dragK = draft.length - 1;
        how = "resize";
      }
      const k = dragK;
      const orig = { ...draft[k] };
      const me = e.pointerId;
      if (e.pointerType === "touch") active = me;
      select(orig);
      grid.dataset.drag = how;
      S.audition(t.sound, orig.p);
      S.hold();
      let changed = !el;
      // A finger held still on a note deletes it (a phone has no right-click
      // or Delete key). Until it drifts past PRESS_SLOP, nothing moves.
      let press = null;
      if (S.phone && el && e.pointerType === "touch") {
        const x0 = e.clientX;
        const y0 = e.clientY;
        press = {
          far: (ev) =>
            Math.hypot(ev.clientX - x0, ev.clientY - y0) > PRESS_SLOP,
          timer: setTimeout(() => {
            press = null;
            if (active === me) active = null;
            window.removeEventListener("pointermove", move);
            window.removeEventListener("pointerup", up);
            window.removeEventListener("pointercancel", up);
            draft = null;
            dragK = -1;
            delete grid.dataset.drag;
            readout.hidden = true;
            // The part may have changed since the press (an edit from the
            // artist): delete the pressed note itself, if it is still there.
            const now = track(id).notes.findIndex(
              (x) => x.p === orig.p && x.at === orig.at && x.len === orig.len,
            );
            if (now >= 0) remove(now);
            else draw();
          }, LONG_PRESS_MS),
        };
      }
      const showLen = () => {
        const note = draft[k];
        readout.hidden = how !== "resize";
        readout.textContent = lenLabel(note.len);
        readout.style.setProperty("--x", note.at);
        readout.style.setProperty("--y", hi - note.p);
      };
      const move = (ev) => {
        if (ev.pointerId !== me) return;
        if (press) {
          if (!press.far(ev)) return;
          clearTimeout(press.timer);
          press = null;
        }
        const c = cellAt(grid, ev, n, rows);
        const note = draft[k];
        if (how === "move") {
          const at = Math.max(
            0,
            Math.min(n - note.len, orig.at + c.x - start.x),
          );
          const p = Math.max(0, Math.min(127, orig.p - (c.y - start.y)));
          if (p !== note.p) S.audition(t.sound, p);
          changed ||= at !== orig.at || p !== orig.p;
          note.at = at;
          note.p = p;
          select(note);
        } else {
          const len = Math.max(1, Math.min(n - note.at, c.x - note.at + 1));
          changed ||= len !== orig.len;
          note.len = len;
        }
        draw();
        showLen();
      };
      const up = (ev) => {
        if (ev.pointerId !== me) return;
        if (active === me) active = null;
        if (press) clearTimeout(press.timer);
        press = null;
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
        const notes = draft;
        draft = null;
        dragK = -1;
        delete grid.dataset.drag;
        readout.hidden = true;
        if (changed) {
          S.lastLen = notes[k].len;
          select(notes[k]);
          S.edit([{ op: "setNotes", id, notes }]);
          did("piano roll", el ? how : "add");
        }
        draw();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
      draw();
      showLen();
    });

    // A selected note: Delete removes it, arrows nudge it, Esc lets go.
    activeKey = (e) => {
      if (!grid.isConnected || !S.sel[id]) return;
      const el = document.activeElement;
      if (el?.matches("input, textarea, select")) return;
      const t = track(id);
      const i = t.notes.findIndex(isSel);
      if (i < 0) return;
      if (e.key === "Escape") {
        select(null);
        return draw();
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        return remove(i);
      }
      const dir = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, 1],
        ArrowDown: [0, -1],
      }[e.key];
      if (!dir) return;
      e.preventDefault();
      const note = t.notes[i];
      const moved = {
        ...note,
        at: Math.max(
          0,
          Math.min(n - note.len, note.at + dir[0] * (e.shiftKey ? 4 : 1)),
        ),
        p: Math.max(0, Math.min(127, note.p + dir[1] * (e.shiftKey ? 12 : 1))),
      };
      if (moved.at === note.at && moved.p === note.p) return;
      if (moved.p !== note.p) S.audition(t.sound, moved.p);
      select(moved);
      S.edit([
        {
          op: "setNotes",
          id,
          notes: t.notes.map((x, j) => (j === i ? moved : x)),
        },
      ]);
    };

    const shift = (d) => {
      S.rollLo[id] = Math.max(0, Math.min(100, S.rollLo[id] + d));
      draw();
    };
    const lower = () =>
      h("button", {
        type: "button",
        class: "mini-btn",
        title: "Show lower notes",
        text: "▼",
        onclick: () => shift(-12),
      });
    const higher = () =>
      h("button", {
        type: "button",
        class: "mini-btn",
        title: "Show higher notes",
        text: "▲",
        onclick: () => shift(12),
      });
    if (S.phone)
      return h(
        "div",
        { class: "editor roll", style: { "--c": S.trackColor(t0) } },
        phoneSide(t0, "Piano roll"),
        h(
          "div",
          { class: "ed-main" },
          help(
            "Tap to add · drag to move · drag the right edge to resize · hold a note to delete it · swipe the bar numbers or the keys to look around",
            lower(),
            higher(),
          ),
          scroller,
        ),
      );
    return h(
      "div",
      { class: "editor roll", style: { "--c": S.trackColor(t0) } },
      h(
        "div",
        { class: "ed-side" },
        h(
          "div",
          { class: "ed-tools" },
          h("b", { text: t0.name }),
          lower(),
          higher(),
        ),
        h("span", { class: "hint", text: "Piano roll" }),
      ),
      h(
        "div",
        { class: "ed-main" },
        help(
          "Click to add · drag to move · drag the right edge to resize · click a note, then Delete to remove or arrows to nudge",
        ),
        scroller,
      ),
    );
  };
})();
