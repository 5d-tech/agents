// The studio's scene: the bridge to the harness and the studio shell.
//
// The conversation is Agency's own chat beside the scene (its Chat panel):
// the agent's messages show there, so the scene draws no chat of its own.
// The agent's open question also shows on the scene's answer bar, with
// buttons.
//
// Agent → scene: `beat` / `beatSnapshot` custom events (harness/src/song.ts)
// and `stage` events carrying `{ ops }` (harness/src/stage.ts).
// Scene → agent: custom inputs through `S.send`, held while a turn runs.
(() => {
  const $ = (s) => document.querySelector(s);
  const S = { status: { mode: "replay", busy: false, visible: true } };
  window.S = S;
  S.eventHooks = []; // ui/*.js listen to every event here

  // The audio engine (stage/audio, built by another worker). Until it loads,
  // a no-op stands in so the studio still works silent.
  const SILENT = {
    start() {},
    setBeat() {},
    play() {},
    stop() {},
    isPlaying: () => false,
    onStep() {},
    preview() {},
    audition() {},
    ready: () => Promise.resolve(),
  };
  S.engine = () => window.Engine || SILENT;

  // ── The bridge. Opened as a plain file, there is none: log instead. ──
  const bridge = window.scene || {
    onInit() {},
    onEvent() {},
    onStatus() {},
    send: async (name, data) => console.log("scene.send", name, data),
  };
  // Asks the host to save a file for the person (host-local: no turn).
  S.saveFile = (name, bytes) =>
    bridge.saveFile
      ? bridge.saveFile(name, bytes)
      : Promise.reject(new Error("unsupported-host"));

  // Session files that have arrived under the scene's `fileAccess` folders
  // (the host's `fileAdded` notices, replayed on load). Loaders wait for a
  // file's notice instead of asking for it every few seconds: a probe saw
  // 50+ 404s in 3 minutes for one orchestra part still uploading.
  const arrived = new Set();
  const waiters = new Map(); // path -> [resolve]
  S.files = {
    supported: bridge.onFileAdded instanceof Function,
    has: (path) => arrived.has(path),
    /** Resolves once `path` (e.g. "samples/kit-0.wav") has arrived. */
    wait(path) {
      if (arrived.has(path)) return Promise.resolve();
      return new Promise((resolve) => {
        if (!waiters.has(path)) waiters.set(path, []);
        waiters.get(path).push(resolve);
      });
    },
    /** fn(file) for every notice, a new version of a path included. */
    listeners: [],
  };
  if (S.files.supported)
    bridge.onFileAdded((file) => {
      arrived.add(file.path);
      for (const resolve of waiters.get(file.path) ?? []) resolve();
      waiters.delete(file.path);
      for (const fn of S.files.listeners) fn(file);
    });

  // ── Scene → agent: held while the agent is busy, then sent in order ──
  const RETRY = new Set([
    "not-ready-or-busy",
    "not-visible",
    "scene-not-connected",
    "turn-in-progress",
  ]);
  const outbox = [];
  let sending = false;
  // Queues an input for the agent; it goes once the scene is live and idle.
  S.send = (name, data = {}) => {
    outbox.push([name, data]);
    flush();
  };
  // Sends the oldest held input when the agent is live, idle and visible.
  async function flush() {
    const s = S.status;
    if (sending || !outbox.length || s.mode !== "live" || s.busy || !s.visible)
      return;
    sending = true;
    const item = outbox.shift();
    try {
      await bridge.send(item[0], item[1]);
    } catch (error) {
      const code = String(error?.message || error);
      if (RETRY.has(code)) outbox.unshift(item);
      else {
        console.warn("scene.send failed:", item[0], code);
        if (item[0] !== "edit")
          S.notice?.(
            `That didn't reach the studio (${code}). Try typing it instead.`,
          );
      }
    }
    sending = false;
    setTimeout(flush, 120);
  }

  // ── Notes ──
  // A short line over the studio for what only the scene knows (an export
  // saved, an input that didn't reach the agent). It fades after a while.
  const toast = $("#toast");
  let toastT;
  S.notice = (text) => {
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => (toast.hidden = true), 5000);
  };
  // "Why?" on a caption: the agent answers in Agency's chat.
  S.askWhy = (data) => S.send("why", data);

  // ── The answer bar ──
  // The agent's question (ask_choice) with its answer buttons, at the bottom
  // of the studio: it shows whether or not Agency's Chat panel is open. A tap
  // sends the `choice` input, which the agent reads as if typed; typing in
  // Agency's message box answers too, and either one clears the bar. All
  // buttons look the same, so none reads as already chosen.
  const answers = $("#answers");
  function showAnswers({ question, options }) {
    $("#answers-q").textContent = question || "";
    const row = $("#answers-opts");
    row.replaceChildren(
      ...options.map((text) => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = text;
        b.onclick = () => {
          hideAnswers();
          S.send("choice", { text });
        };
        return b;
      }),
    );
    answers.hidden = false;
    $("#studio").classList.add("asking");
  }
  function hideAnswers() {
    answers.hidden = true;
    $("#studio").classList.remove("asking");
  }

  // ── The beat ──
  // S.beat is the scene's copy of the song; ui/*.js draws it. Harness changes
  // arrive as `beat` / `beatSnapshot` events (replayed after a reload, so the
  // same log gives the same song); hand edits apply here at once (S.edit) and
  // go to the harness debounced, as one `edit` input.
  S.cid = Math.random().toString(36).slice(2, 8);
  S.beat = window.Beat.emptyBeat();
  // Redraws and hands the beat to the audio engine; the UI sets S.render.
  // The artist's own palette (beat.look), over its era theme: inline custom
  // properties win over the theme's block. Lines follow the ink.
  function applyLook(look) {
    if (look) document.documentElement.dataset.look = "";
    else delete document.documentElement.dataset.look;
    const root = document.documentElement.style;
    const { LOOK_TOKENS = [], contrast } = window.Beat;
    for (const k of LOOK_TOKENS) {
      if (look) root.setProperty(`--${k}`, look[k]);
      else root.removeProperty(`--${k}`);
    }
    // Text on the accent: white or near-black, whichever reads better.
    if (look && contrast) {
      root.setProperty(
        "--on-accent",
        contrast("#ffffff", look.accent) >= contrast("#111111", look.accent)
          ? "#ffffff"
          : "#111111",
      );
      // Native controls (scrollbars, range tracks) follow the palette's lightness.
      root.setProperty(
        "color-scheme",
        contrast(look.bg, "#000000") > contrast(look.bg, "#ffffff")
          ? "light"
          : "dark",
      );
    } else
      for (const k of ["--on-accent", "color-scheme"]) root.removeProperty(k);
    for (const [k, a] of [
      ["line", "12%"],
      ["line-2", "24%"],
    ]) {
      if (look)
        root.setProperty(
          `--${k}`,
          `color-mix(in srgb, ${look.ink} ${a}, transparent)`,
        );
      else root.removeProperty(`--${k}`);
    }
  }
  S.changed = () => {
    document.documentElement.dataset.theme = S.beat.theme || "studio";
    applyLook(S.beat.look);
    S.render?.();
    S.engine().setBeat(S.beat);
  };

  let seq = 0;
  let pending = [];
  let editT;
  // Ops that replace each other when sent together: the last one wins.
  const sameTarget = (op) =>
    op.op === "setLever"
      ? `lever ${op.id} ${op.kind}`
      : op.op === "setHit"
        ? `hit ${op.id} ${op.at}`
        : op.op === "setHits" || op.op === "setNotes"
          ? `${op.op} ${op.id}`
          : null;
  // Applies hand edits here now, then sends them to the agent after a pause.
  // `mark` ("undo" or "redo") tags undo and redo ops for a replay.
  S.edit = (ops, { history = true, mark } = {}) => {
    const before = S.beat;
    const done = [];
    for (const op of ops) {
      const o = { ...op, by: `${S.cid}:${++seq}${mark ? `:${mark}` : ""}` };
      const r = window.Beat.apply(S.beat, o);
      if ("error" in r) console.warn("edit not applied:", r.error);
      else {
        S.beat = r.beat;
        done.push(o);
      }
    }
    if (!done.length) return;
    if (history) S.history?.hand(before, done);
    for (const o of done) {
      const k = sameTarget(o);
      if (k) pending = pending.filter((x) => sameTarget(x) !== k);
      pending.push(o);
    }
    S.changed();
    clearTimeout(editT);
    editT = setTimeout(sendEdits, 250);
  };
  // Sends the pending edits, in inputs well under the 64 KiB cap.
  // Sends now what a pause would send (undo flushes first).
  S.flushEdits = () => {
    clearTimeout(editT);
    sendEdits();
  };
  function sendEdits() {
    S.history?.close();
    const ops = pending;
    pending = [];
    let chunk = [];
    let size = 0;
    for (const op of ops) {
      const n = JSON.stringify(op).length;
      if (chunk.length && size + n > 40000) {
        S.send("edit", { ops: chunk });
        chunk = [];
        size = 0;
      }
      chunk.push(op);
      size += n;
    }
    if (chunk.length) S.send("edit", { ops: chunk });
  }

  // What a harness op makes worth a glow: a new track or lever, or a part or
  // sound that changed. Hand edits never glow.
  function glowFor(op) {
    const t = S.beat.tracks.find((x) => x.id === op.id);
    if (op.op === "addTrack") return { track: op.track?.id, tag: "new" };
    if (op.op === "setLever" && t && !t.levers.some((l) => l.kind === op.kind))
      return { lever: `${op.id}:${op.kind}`, tag: "new" };
    if (
      ["setHits", "setHit", "setNotes"].includes(op.op) ||
      (op.op === "updateTrack" && op.sound !== undefined)
    )
      return { track: op.id, tag: "changed" };
    return null;
  }
  // Applies ops from the harness, skipping echoes of this scene's own edits.
  function applyBeatOps(ops, replay) {
    let any = false;
    const before = S.beat;
    const applied = [];
    const glows = [];
    for (const op of ops) {
      if (op.by && String(op.by).startsWith(`${S.cid}:`)) continue;
      const g = replay ? null : glowFor(op);
      const r = window.Beat.apply(S.beat, op);
      if (!("error" in r)) {
        S.beat = r.beat;
        any = true;
        applied.push(op);
        if (g) glows.push(g);
      }
    }
    if (any) S.history?.[replay ? "replayed" : "harness"](before, applied);
    if (any) S.changed();
    if (glows.length) S.glow?.(glows);
  }
  // A whole beat from the harness: it replaces ours, then edits the harness
  // hasn't seen yet go back on top.
  let snapParts = [];
  function applySnapshot(d) {
    const part = Number(d.part);
    const of = Number(d.of);
    // Parts outside 0 <= part < of <= 64 are ignored (song.ts MAX_PARTS).
    if (!Number.isInteger(part) || !Number.isInteger(of)) return;
    if (part < 0 || part >= of || of > 64) return;
    if (part === 0) snapParts = [];
    snapParts[part] = String(d.chunk ?? "");
    if (
      part !== of - 1 ||
      snapParts.filter((x) => x !== undefined).length !== of
    )
      return;
    const beat = window.Beat.parseBeat(JSON.parse(snapParts.join("")));
    snapParts = [];
    if (!beat) return;
    S.beat = beat;
    const unsent = [
      ...outbox.filter((i) => i[0] === "edit").flatMap((i) => i[1].ops),
      ...pending,
    ];
    S.beat = window.Beat.applyAll(S.beat, unsent).beat;
    S.changed();
  }

  // ── The ops ──
  const OPS = {};
  S.OPS = OPS;
  // Held until the turn ends, so the bar comes after the question's message.
  // Replayed too (the scene loads after the question when the person
  // approves it, or on a reload): a later answer in the log clears it.
  let heldChoices = null;
  OPS.choices = (op) => {
    if (Array.isArray(op.options) && op.options.length)
      heldChoices = {
        question: String(op.question ?? ""),
        options: op.options.map(String),
      };
  };

  // ── Events from the agent, handled in order ──
  let queue = Promise.resolve();
  bridge.onEvent((event, replay) => {
    const p = event?.payload;
    if (!p) return;
    queue = queue
      .then(() => handle(p, event, !!replay))
      .catch((e) => console.error(e));
  });
  // Applies one event: beat changes, stage ops, and the answer bar.
  async function handle(p, event, replay) {
    for (const f of S.eventHooks) f(p, event, replay);
    switch (p.type) {
      case "echoCommand": {
        // An answer, typed or tapped, ends the open question. Why? doesn't:
        // it is answered on the side, in its caption's bubble.
        const c = p.command;
        const typed = c.type === "prompt" && event.sender?.kind !== "system";
        if (typed || (c.type === "custom" && c.name === "choice")) {
          heldChoices = null;
          hideAnswers();
        }
        return;
      }
      case "turnEnd":
        if (heldChoices) showAnswers(heldChoices);
        heldChoices = null;
        return;
      case "custom":
        if (event.commandId) return;
        if (p.name === "beat") return applyBeatOps(p.data?.ops ?? [], replay);
        if (p.name === "beatSnapshot") return applySnapshot(p.data ?? {});
        if (p.name !== "stage") return;
        for (const op of p.data?.ops ?? []) {
          const f = op && OPS[op.op];
          if (f) await f(op, replay);
          else console.warn("unknown op", op);
        }
        return;
      default:
        return;
    }
  }

  // The first time the studio goes live in a chat, the agent hears of it, so
  // the artist's welcome waits until the person can see the studio. An echo
  // of that input in the replayed log means it was already sent.
  let openedSeen = false;
  let openedChecked = false;
  S.eventHooks.push((p) => {
    if (
      p.type === "echoCommand" &&
      p.command?.type === "custom" &&
      p.command.name === "studio.opened"
    )
      openedSeen = true;
  });
  bridge.onStatus((s) => {
    if (s.mode === "live" && !openedChecked) {
      openedChecked = true;
      // After the replayed events already queued are handled.
      queue = queue.then(() => {
        if (!openedSeen) S.send("studio.opened");
      });
    }
    S.status = { mode: s.mode, busy: !!s.busy, visible: s.visible !== false };
    S.onStatus?.();
    flush();
  });
})();
