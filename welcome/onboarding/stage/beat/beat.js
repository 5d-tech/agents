// The beatmaker in the scene: one row of kicks to tap ("Press some pads!"); after a few taps
// the agent offers instruments ("Here, add an instrument."); once there's a
// beat, a big Amplify button. It's pressed twice, and each time the agent's
// robot flies out and does it (bot.js: "Let me add to your beat!"), landing
// on a pad on the downbeat with the bigger beat; the second, the max-out, in
// a splat. The console turns to colour, the finished beat plays once through
// and ends on one last hit ("That is the end"), and it tells the agent it's
// done.
//
// The music is made here, on Web Audio synths, through the
// beat's own mix into the audio engine's effects bus. Amplify's arrangement
// comes from the arranger (onboarding/beat/arrange.js, BeatArrange), with the
// recipe the agent sends for each press; tapping after Amplify re-arranges at
// once with the same recipe. The world behind it (the synthwave sunset, and
// in deep mode the console in 3D) is world.js (BeatWorld).
//
// Ops (E.ops):
//   beat.open {intro, done, amplify, lines, play, rows, free}   up, fresh.
//            intro: from the room's waves into the sunset. done / amplify:
//            the inputs it sends. lines: what the agent says ({start, add,
//            amp, max, nudge, end}). play: { idle, nudge, finale } in seconds
//            (when it offers "Want me to max it out?", when it presses Amplify for
//            them). rows: a beat to start from ([{ id, cells: "y..." }]).
//            free (played again after the welcome): no nudge, and Amplify
//            is never pressed for them
//   beat.amp {recipe: {level, moves}}   Amplify's next level
//   beat.close   the sunset goes back into the room, and it's gone
// Sends: <amplify> {rows, level}, <done> {rows}; rows: [{ id, cells: "y..." }].
(() => {
  const E = window.E;
  const A = () => window.BeatArrange;
  const AE = () => window.AudioEngine;
  const W = () => window.BeatWorld;
  /** Web Audio's factory for a curve node, called by name. */
  const CREATE_CURVE_NODE = "createWaveShaper";
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const mtof = (n) => 440 * 2 ** ((n - 69) / 12);

  const STEPS = 16;
  const LEVELS = 5;
  const MAX_ROWS = 10;
  // the button, by how many times it's been pressed (twice in all)
  const AMP_LABELS = ["✦ Amplify", "✦ MAX IT OUT ✦"];
  const HALO_COLORS = ["#ff7fd0", "#ffd65c", "#c8ff5a", "#5fe6ff", "#c3a8ff"];
  const INSTR = () => A().INSTR;
  // The pads on a phone, or null in the wide layout.
  const swipe = () => (window.BeatSwipe?.on ? window.BeatSwipe : null);
  const role = (id) => A().role(id);
  const MELODIC = new Set(["bass", "chords", "pad", "lead"]);

  // ---------------------------------------------------------------------------
  // State
  let root = null; // .bm
  let S = null;
  let opts = null;
  const blank = () => new Array(STEPS).fill(false);
  const count = (steps) => steps.reduce((n, on) => n + (on ? 1 : 0), 0);
  const totalHits = () => S.rows.reduce((n, r) => n + count(r.steps), 0);
  const $ = (s) => root?.querySelector(s);
  const $$ = (s) => (root ? [...root.querySelectorAll(s)] : []);
  const fresh = () => ({
    rows: [{ id: "kick", steps: blank() }], // theirs
    stage: "tap", // tap → picking → fill → ready → amped
    amp: null, // the arrangement
    recipe: null,
    view: "yours",
    bpm: 96,
    playing: false,
    step: 0,
    bar: 0,
    shownStep: -1,
    shownBar: 0,
    busy: false,
    newRows: new Set(),
    final: false,
    opened: 0, // when it opened (ms)
    lastTap: 0,
    nudged: false,
    auto: false, // the agent pressing it for them
    land: null, // { at, go }: an arrangement, for the downbeat at `at`
    held: false,
    landedAt: 0,
    endAt: 0, // the downbeat the song ends on
  });

  // ---------------------------------------------------------------------------
  // The page
  const SPEAKER_FACE = `<svg viewBox="0 0 100 130" aria-hidden="true">
      <defs>
        <linearGradient id="bm-holo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8fd8"/><stop offset="0.35" stop-color="#c3a8ff"/><stop offset="0.65" stop-color="#84efff"/><stop offset="1" stop-color="#d6ff7f"/></linearGradient>
        <linearGradient id="bm-chrome" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="0.3" stop-color="#dfe4ec"/><stop offset="0.5" stop-color="#8f98aa"/><stop offset="0.68" stop-color="#eef1f6"/><stop offset="1" stop-color="#aeb6c6"/></linearGradient>
        <radialGradient id="bm-well" cx="0.5" cy="0.45" r="0.6"><stop offset="0" stop-color="#2c3352"/><stop offset="0.75" stop-color="#0d1022"/><stop offset="1" stop-color="#070914"/></radialGradient>
        <radialGradient id="bm-dome" cx="0.38" cy="0.32" r="0.75"><stop offset="0" stop-color="#ffffff"/><stop offset="0.35" stop-color="#dfe4ec"/><stop offset="0.7" stop-color="#9aa3b4"/><stop offset="1" stop-color="#5d667d"/></radialGradient>
      </defs>
      <rect x="2" y="2" width="96" height="126" rx="34" fill="url(#bm-chrome)"/>
      <rect x="7" y="7" width="86" height="116" rx="30" fill="url(#bm-holo)" opacity="0.28"/>
      <rect x="18" y="13" width="64" height="38" rx="13" fill="#0b0f22" stroke="#5d667d" stroke-width="1.5"/>
      <rect class="eye" x="32" y="21" width="9" height="11" rx="4" fill="#84efff"/>
      <rect class="eye" x="59" y="21" width="9" height="11" rx="4" fill="#84efff"/>
      <g fill="#ff8fd8"><rect class="bar" x="37" y="36" width="4" height="9" rx="2"/><rect class="bar" x="43" y="36" width="4" height="9" rx="2"/><rect class="bar" x="49" y="36" width="4" height="9" rx="2"/><rect class="bar" x="55" y="36" width="4" height="9" rx="2"/><rect class="bar" x="61" y="36" width="4" height="9" rx="2"/></g>
      <circle cx="50" cy="88" r="33" fill="#0b0f22" stroke="url(#bm-chrome)" stroke-width="3"/>
      <g class="cone"><circle cx="50" cy="88" r="28" fill="url(#bm-well)"/><circle cx="50" cy="88" r="20" fill="none" stroke="url(#bm-holo)" stroke-width="1.5" opacity="0.6"/><circle cx="50" cy="88" r="10" fill="url(#bm-dome)"/></g>
    </svg>`;
  const TOWER = `<svg viewBox="0 0 90 210" aria-hidden="true">
      <rect x="2" y="2" width="86" height="206" rx="18" fill="url(#bm-chrome)"/>
      <rect x="6" y="6" width="78" height="198" rx="15" fill="#151a32"/>
      <g class="tw"><circle cx="45" cy="34" r="12" fill="url(#bm-well)" stroke="#5d667d" stroke-width="2"/><circle cx="45" cy="34" r="5" fill="url(#bm-dome)"/></g>
      <circle cx="45" cy="92" r="31" fill="#070914" stroke="url(#bm-chrome)" stroke-width="3"/>
      <g class="cone"><circle cx="45" cy="92" r="26" fill="url(#bm-well)"/><circle cx="45" cy="92" r="9" fill="url(#bm-dome)"/></g>
      <circle cx="45" cy="162" r="31" fill="#070914" stroke="url(#bm-chrome)" stroke-width="3"/>
      <g class="cone"><circle cx="45" cy="162" r="26" fill="url(#bm-well)"/><circle cx="45" cy="162" r="9" fill="url(#bm-dome)"/></g>
    </svg>`;
  const PLAY_ICON =
    '<svg viewBox="0 0 16 16"><path d="M4 2.5v11l9-5.5z"/></svg>';
  const PAUSE_ICON =
    '<svg viewBox="0 0 16 16"><path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z"/></svg>';
  const HAND =
    '<svg viewBox="0 0 24 24" width="44" height="44"><path fill="#fff" stroke="#3a1d0b" stroke-width="1.2" d="M9 11V4.5a1.5 1.5 0 0 1 3 0V10l.5-.1V8.5a1.5 1.5 0 0 1 3 0v1.8l.4-.1a1.5 1.5 0 0 1 2.6 1V15c0 3.3-2.2 6-5.6 6h-1.3c-2 0-3.4-.8-4.6-2.4L4.4 15a1.5 1.5 0 0 1 2.3-1.9L9 15z"/></svg>';
  const PAGE = `
    <div class="app arriving">
      <div class="rig">
        <div class="tower outer"></div>
        <div class="tower"></div>
        <section class="maker" aria-label="Beatmaker">
          <div class="in">
            <div class="top">
              <button class="play" data-bm="play" aria-label="Play">${PLAY_ICON}</button>
              <span class="bpm"><b data-bm="bpm">96</b> BPM</span>
              <span class="bars" data-bm="bars">Bar <i></i><i></i><i></i><i></i></span>
              <span class="spacer"></span>
              <div class="ab" data-bm="ab" role="group" aria-label="Which version">
                <button data-view="yours">Yours</button>
                <button data-view="amp">Amplified</button>
              </div>
              <div class="vol" data-bm="vol">
                <button class="vol-btn" data-bm="vol-btn" aria-label="Mute">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path class="spk-body" d="M4 9h4l5-4v14l-5-4H4z"/><path class="w1" d="M16 9.5a3.5 3.5 0 0 1 0 5"/><path class="w2" d="M18.5 7a7 7 0 0 1 0 10"/><path class="x" d="M16 9l5 6M21 9l-5 6"/></svg>
                </button>
                <input type="range" data-bm="vol-range" min="0" max="100" value="80" aria-label="Volume">
              </div>
            </div>
            <div class="grid-wrap" data-bm="grid-wrap"><div class="grid" data-bm="grid"></div></div>
            <div class="under">
              <button class="add" data-bm="add">+ Add instruments</button>
              <span class="count" data-bm="count"></span>
            </div>
            <div class="amp-row"><button class="amp-btn" data-bm="amp"><span class="amp-ring"><i></i></span><span class="amp-fill"><i></i></span><span class="amp-label">✦ Amplify</span></button></div>
          </div>
          <div class="bm-chat" data-bm="chat" aria-live="polite">
            <div class="spk" data-bm="spk" aria-hidden="true">${SPEAKER_FACE}</div>
            <p data-bm="line"></p>
          </div>
          <canvas class="halo" data-bm="halo" aria-hidden="true"></canvas>
        </section>
        <div class="tower"></div>
        <div class="tower outer"></div>
      </div>
    </div>
    <div class="scrim" data-bm="scrim"></div>
    <section class="picker" data-bm="picker" aria-label="Add instruments" aria-hidden="true">
      <h2>Add instruments</h2>
      <p class="left" data-bm="left"></p>
      <div data-bm="groups"></div>
      <div class="actions">
        <button class="btn ghost" data-bm="pick-cancel">Not now</button>
        <button class="btn main" data-bm="pick-add" disabled>Add</button>
      </div>
    </section>`;
  const el = (name) => $(`[data-bm="${name}"]`);

  // ---------------------------------------------------------------------------
  // The agent's words: a bubble in front of the pads, its words dropping in
  // while its face talks, then gone.
  let sayToken = 0;
  const WORD_S = 0.085;
  const timers = new Set();
  const later = (fn, ms) => {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
    return t;
  };
  // `flies`: its face isn't in the bubble, as the robot is on its way out of
  // it. Returns where the face is, in the window's px.
  function say(text, flies = false) {
    if (!root || !text) return { x: innerWidth / 2, y: innerHeight / 2 };
    const me = ++sayToken;
    const chat = el("chat"),
      p = el("line"),
      spk = el("spk");
    const words = String(text).split(" ");
    p.innerHTML = words
      .map(
        (w, i) =>
          `<span class="w" style="animation-delay:${(0.15 + i * WORD_S).toFixed(2)}s">${E.esc(w)}</span>`,
      )
      .join(" ");
    chat.classList.remove("on");
    chat.classList.toggle("flown", flies);
    void chat.offsetWidth;
    chat.classList.add("on");
    spk.classList.add("talk");
    const talk = 150 + words.length * WORD_S * 1000 + 300;
    later(() => {
      if (me === sayToken) spk.classList.remove("talk");
    }, talk);
    later(
      () => {
        if (me === sayToken) chat.classList.remove("on");
      },
      talk + 1400 + words.length * 180,
    );
    lines.push(String(text));
    const r = chat.getBoundingClientRect();
    return { x: r.left + 40, y: r.top + r.height / 2 };
  }
  const lines = [];

  // ---------------------------------------------------------------------------
  // Amplify's light: streaks racing round the console's edge while it
  // listens, a flash on the drop (on a canvas at 1x).
  const halo = (() => {
    let cv = null,
      g = null,
      raf = 0,
      mode = "off",
      t0 = 0,
      W_ = 0,
      H_ = 0,
      R = 22;
    const PAD = 28;
    function size() {
      const m = $(".maker");
      if (!m || !cv) return;
      const r = m.getBoundingClientRect();
      W_ = r.width;
      H_ = r.height;
      cv.width = Math.ceil(W_ + PAD * 2);
      cv.height = Math.ceil(H_ + PAD * 2);
      cv.style.left = `${-PAD}px`;
      cv.style.top = `${-PAD}px`;
      cv.style.width = `${cv.width}px`;
      cv.style.height = `${cv.height}px`;
    }
    function perim() {
      return 2 * (W_ + H_ - 4 * R) + 2 * Math.PI * R;
    }
    function at(d) {
      const L = perim();
      d = ((d % L) + L) % L;
      const top = W_ - 2 * R,
        side = H_ - 2 * R,
        arc = (Math.PI * R) / 2;
      const segs = [
        [top / 2, (u) => [W_ / 2 + u, H_]],
        [
          arc,
          (u) => {
            const a = Math.PI / 2 - u / R;
            return [W_ - R + Math.cos(a) * R, H_ - R + Math.sin(a) * R];
          },
        ],
        [side, (u) => [W_, H_ - R - u]],
        [
          arc,
          (u) => {
            const a = -u / R;
            return [W_ - R + Math.cos(a) * R, R + Math.sin(a) * R];
          },
        ],
        [top, (u) => [W_ - R - u, 0]],
        [
          arc,
          (u) => {
            const a = -Math.PI / 2 - u / R;
            return [R + Math.cos(a) * R, R + Math.sin(a) * R];
          },
        ],
        [side, (u) => [0, R + u]],
        [
          arc,
          (u) => {
            const a = Math.PI - u / R;
            return [R + Math.cos(a) * R, H_ - R + Math.sin(a) * R];
          },
        ],
        [top / 2, (u) => [R + u, H_]],
      ];
      for (const [len, f] of segs) {
        if (d <= len) return f(d);
        d -= len;
      }
      return [W_ / 2, H_];
    }
    function frame(now) {
      if (!g) return;
      const t = (now - t0) / 1000;
      g.clearRect(0, 0, cv.width, cv.height);
      g.save();
      g.translate(PAD, PAD);
      g.globalCompositeOperation = "lighter";
      const L = perim();
      if (mode === "run") {
        for (let k = 0; k < 5; k++) {
          const dir = k % 2 ? -1 : 1,
            speed = 520 + k * 90,
            len = 180 + k * 20;
          const head = dir * (t * speed + k * (L / 5));
          for (let i = 0; i < 18; i++) {
            const [x, y] = at(head - dir * (i / 18) * len);
            g.globalAlpha = (1 - i / 18) * 0.85;
            g.fillStyle = HALO_COLORS[k];
            g.beginPath();
            g.arc(x, y, 3.2 - i * 0.12, 0, Math.PI * 2);
            g.fill();
          }
        }
      } else if (mode === "drop") {
        const a = Math.max(0, 1 - t / 0.9);
        g.globalAlpha = a;
        g.lineWidth = 3 + 6 * a;
        const grad = g.createLinearGradient(0, 0, W_, H_);
        HALO_COLORS.forEach((c, i) => {
          grad.addColorStop(i / (HALO_COLORS.length - 1), c);
        });
        g.strokeStyle = grad;
        g.beginPath();
        g.roundRect(0, 0, W_, H_, R);
        g.stroke();
        if (a <= 0) return stopNow();
      }
      g.restore();
      raf = requestAnimationFrame(frame);
    }
    function stopNow() {
      cancelAnimationFrame(raf);
      mode = "off";
      cv?.classList.remove("on");
      g?.clearRect(0, 0, cv.width, cv.height);
    }
    return {
      mount() {
        cv = el("halo");
        g = cv.getContext("2d");
      },
      start() {
        if (calm.matches || !cv || root?.classList.contains("deep")) return;
        size();
        mode = "run";
        t0 = performance.now();
        cv.classList.add("on");
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(frame);
      },
      drop() {
        if (calm.matches || !cv || root?.classList.contains("deep"))
          return stopNow();
        size();
        mode = "drop";
        t0 = performance.now();
        cv.classList.add("on");
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(frame);
      },
      stop: stopNow,
      unmount() {
        stopNow();
        cv = null;
        g = null;
      },
    };
  })();

  // ---------------------------------------------------------------------------
  // Audio: the synths, through the beat's own mix (sends, drive,
  // pump, a filter for the sweeps, width), its own volume, into the audio
  // engine's effects bus.
  let ctx = null,
    noise = null,
    out,
    comp,
    dry,
    wet,
    saturator,
    drums,
    music,
    duck,
    verb,
    verbOut,
    delay,
    delayOut,
    volume,
    sweep;
  let ch = {};
  const SEND = {
    kick: 0.03,
    snare: 0.22,
    hat: 0.06,
    open: 0.14,
    shaker: 0.1,
    perc: 0.2,
    tom: 0.22,
    bass: 0,
    chords: 0.3,
    pad: 0.4,
    lead: 0.3,
  };
  const PAN = {
    hat: 0.35,
    openhat: 0.3,
    shaker: -0.45,
    rim: 0.3,
    conga: -0.3,
    cowbell: 0.4,
    tom: -0.15,
    keys: -0.2,
    pluck: 0.2,
    clap: 0.08,
  };

  function ensureAudio() {
    const rig = AE()?.rig;
    if (ctx && rig && ctx !== rig.ctx) teardownAudio();
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume().catch(() => {});
      return !!ctx;
    }
    ctx = rig?.ctx ?? null;
    if (!ctx) {
      if (AE()) {
        AE()
          .start?.()
          .catch?.(() => {});
        return false;
      }
      // the scene's one context (sound/sfx.js), made ahead in idle time
      ctx = window.Sfx?.context() ?? new AudioContext();
    }
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -3;
    limit.knee.value = 0;
    limit.ratio.value = 20;
    limit.attack.value = 0.002;
    limit.release.value = 0.12;
    volume = ctx.createGain();
    volume.gain.value = volCurve(vol.level);
    out = ctx.createGain();
    out
      .connect(limit)
      .connect(volume)
      // through the scene's one output, so the corner mute silences it
      .connect(rig?.sfx ?? window.Sfx?.bus?.() ?? ctx.destination);
    comp = ctx.createDynamicsCompressor();
    sweep = ctx.createBiquadFilter();
    sweep.type = "highpass";
    sweep.frequency.value = 10;
    sweep.Q.value = 0.7;
    dry = ctx.createGain();
    wet = ctx.createGain();
    saturator = ctx[CREATE_CURVE_NODE]();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / 1023) * 2 - 1;
      curve[i] = Math.tanh(x * 2.2) / Math.tanh(2.2);
    }
    saturator.curve = curve;
    comp.connect(sweep);
    sweep.connect(dry).connect(out);
    sweep.connect(saturator).connect(wet).connect(out);
    drums = ctx.createGain();
    drums.connect(comp);
    duck = ctx.createGain();
    duck.connect(comp);
    music = ctx.createGain();
    music.connect(duck);
    verb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 2.4);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const b = ir.getChannelData(c);
      for (let i = 0; i < len; i++)
        b[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3.2;
    }
    verb.buffer = ir;
    verbOut = ctx.createGain();
    verbOut.gain.value = 0.8;
    verb.connect(verbOut).connect(comp);
    delay = ctx.createDelay(1.5);
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const dl = ctx.createBiquadFilter();
    dl.type = "lowpass";
    dl.frequency.value = 2600;
    delay.connect(dl).connect(fb).connect(delay);
    delayOut = ctx.createGain();
    delayOut.gain.value = 0.7;
    dl.connect(delayOut).connect(comp);
    delayOut.connect(verb);
    setMode();
    return true;
  }
  function teardownAudio(ms = 0) {
    const nodes = [out, volume];
    const cut = () => {
      try {
        for (const n of nodes) n?.disconnect();
      } catch {}
    };
    if (ms) setTimeout(cut, ms);
    else cut();
    ctx = null;
    ch = {};
  }
  function channel(id) {
    if (ch[id]) return ch[id];
    const g = ctx.createGain();
    const pan = ctx.createStereoPanner();
    g.connect(pan).connect(MELODIC.has(role(id)) ? music : drums);
    const send = ctx.createGain();
    g.connect(send).connect(verb);
    const dsend = ctx.createGain();
    g.connect(dsend).connect(delay);
    ch[id] = { g, pan, send, dsend };
    applySends(id);
    return ch[id];
  }
  const amped = () => !!S && S.view === "amp" && !!S.amp;
  function applySends(id) {
    const c = ch[id];
    if (!c) return;
    const a = amped(),
      lvl = a ? S.amp.level : 0,
      mix = a ? S.amp.mix : null;
    const r = role(id);
    c.send.gain.value = a
      ? SEND[r] * (1 + 0.15 * (lvl - 1)) * (mix.space / 0.7)
      : 0;
    c.dsend.gain.value =
      a &&
      (r === "lead" ||
        (r === "chords" && lvl >= 2) ||
        (r === "perc" && lvl >= 4))
        ? 0.16 + 0.03 * lvl
        : 0;
    c.pan.pan.value = (PAN[id] ?? 0) * (a ? mix.width : 0.25);
  }
  function setMode() {
    if (!ctx) return;
    const a = amped(),
      lvl = a ? S.amp.level : 0;
    // the drop is louder, squeezed harder so it doesn't clip
    const drop = a && S.amp.moves?.includes("drop");
    comp.threshold.value = drop ? -20 : a ? -22 : -4;
    comp.ratio.value = drop ? 4 : a ? 3.5 : 1.3;
    comp.attack.value = 0.006;
    comp.release.value = 0.16;
    dry.gain.value = 1;
    wet.gain.value = a ? S.amp.mix.drive : 0;
    out.gain.cancelScheduledValues(0);
    out.gain.value =
      S.final && S.ending
        ? out.gain.value
        : drop
          ? 1.05
          : a
            ? lvl >= 4
              ? 0.74
              : 0.8
            : 0.7;
    sweep.frequency.cancelScheduledValues(0);
    sweep.frequency.value = 10;
    delay.delayTime.value = (60 / S.bpm) * 0.75;
    for (const id in ch) applySends(id);
  }

  function env(g, t, peak, decay, attack = 0.002) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  function noiseHit(t, dur, type, freq, q, vel, dest, attack = 0.001) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    env(g, t, vel, dur, attack);
    s.connect(f).connect(g).connect(dest);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + attack + 0.05);
  }
  function tone(t, type, f0, f1, glide, vel, dur, dest, attack = 0.002) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0)
      o.frequency.exponentialRampToValueAtTime(f1, t + glide);
    const g = ctx.createGain();
    env(g, t, vel, dur, attack);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + attack + 0.05);
    return o;
  }
  function duckAt(t) {
    const g = duck.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(S.amp.mix.pump, t);
    g.linearRampToValueAtTime(1, t + 0.24);
  }
  const stepDur = () => 60 / S.bpm / 4;

  const VOICE = {
    kick(t, v, d) {
      const a = amped();
      tone(t, "sine", a ? 150 : 160, a ? 44 : 52, 0.11, v, a ? 0.55 : 0.38, d);
      if (a) {
        noiseHit(t, 0.012, "highpass", 2500, 0.7, v * 0.3, d);
        if (S.amp.level >= 2)
          tone(t, "sine", 55, 50, 0.3, v * 0.35, 0.6, d, 0.004);
        duckAt(t);
      }
    },
    snare(t, v, d) {
      const a = amped();
      noiseHit(t, a ? 0.22 : 0.16, "highpass", 1500, 0.7, v * 0.55, d);
      tone(t, "triangle", 210, 150, 0.08, v * 0.45, 0.11, d);
    },
    clap(t, v, d) {
      const s = ctx.createBufferSource();
      s.buffer = noise;
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = 1150;
      f.Q.value = 1.4;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      for (let k = 0; k < 3; k++) {
        g.gain.setValueAtTime(v * 0.9, t + k * 0.011);
        g.gain.exponentialRampToValueAtTime(v * 0.08, t + k * 0.011 + 0.009);
      }
      g.gain.setValueAtTime(v * 0.8, t + 0.034);
      g.gain.exponentialRampToValueAtTime(
        0.0001,
        t + 0.034 + (amped() ? 0.22 : 0.15),
      );
      s.connect(f).connect(g).connect(d);
      s.start(t);
      s.stop(t + 0.35);
    },
    hat(t, v, d) {
      noiseHit(t, 0.04, "highpass", 7600, 0.6, v * 0.32, d);
    },
    openhat(t, v, d) {
      noiseHit(t, 0.28, "highpass", 7000, 0.6, v * 0.26, d);
    },
    shaker(t, v, d) {
      noiseHit(t, 0.07, "bandpass", 5600, 1.3, v * 0.4, d, 0.014);
    },
    rim(t, v, d) {
      tone(t, "triangle", 1750, 1700, 0.02, v * 0.3, 0.035, d);
      noiseHit(t, 0.02, "bandpass", 3200, 2, v * 0.2, d);
    },
    conga(t, v, d) {
      tone(t, "sine", 370, 310, 0.04, v * 0.55, 0.2, d);
    },
    tom(t, v, d, note) {
      const f = note ? mtof(note) : 200;
      tone(t, "sine", f, f / 2, 0.25, v * 0.65, 0.34, d);
    },
    cowbell(t, v, d) {
      const f = ctx.createBiquadFilter();
      f.type = "bandpass";
      f.frequency.value = 850;
      f.Q.value = 1.5;
      f.connect(d);
      tone(t, "square", 545, 545, 0, v * 0.12, 0.28, f);
      tone(t, "square", 815, 815, 0, v * 0.12, 0.28, f);
    },
    bass(t, v, d, note) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = mtof(note);
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.Q.value = 5;
      f.frequency.setValueAtTime(280, t);
      f.frequency.exponentialRampToValueAtTime(1500, t + 0.012);
      f.frequency.exponentialRampToValueAtTime(320, t + 0.25);
      const g = ctx.createGain();
      env(g, t, v * 0.32, Math.min(stepDur() * 2.2, 0.45), 0.004);
      o.connect(f).connect(g).connect(d);
      o.start(t);
      o.stop(t + 0.6);
      if (amped())
        tone(
          t,
          "sine",
          mtof(note - 12),
          0,
          0,
          v * 0.22,
          Math.min(stepDur() * 2.2, 0.45),
          d,
          0.004,
        );
    },
    sub(t, v, d, note) {
      const glide = amped() && S.amp.level >= 2;
      tone(
        t,
        "sine",
        mtof(note) * (glide ? 1.7 : 1.3),
        mtof(note),
        glide ? 0.07 : 0.03,
        v * 0.75,
        0.85,
        d,
        0.003,
      );
    },
    keys(t, v, d, _note, chord) {
      for (const n of chord) {
        tone(t, "triangle", mtof(n), 0, 0, v * 0.09, 1.1, d, 0.004);
        tone(t, "sine", mtof(n + 12), 0, 0, v * 0.035, 0.6, d, 0.004);
      }
    },
    pad(t, v, d, _note, chord, len) {
      const notes =
        amped() && S.amp.level >= 4 ? [...chord, chord[0] + 12] : chord;
      const k = 0.04 * (3 / Math.max(3, notes.length));
      for (const n of notes)
        for (const det of [-8, 8]) {
          const o = ctx.createOscillator();
          o.type = "sawtooth";
          o.frequency.value = mtof(n);
          o.detune.value = det;
          const f = ctx.createBiquadFilter();
          f.type = "lowpass";
          f.frequency.value = 1300;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, t);
          g.gain.linearRampToValueAtTime(v * k, t + Math.min(0.35, len * 0.3));
          g.gain.setValueAtTime(v * k, t + len);
          g.gain.linearRampToValueAtTime(0.0001, t + len + 0.5);
          // The two detuned voices either side, wider with each level.
          const p = ctx.createStereoPanner();
          p.pan.value =
            (det < 0 ? -1 : 1) * (amped() ? S.amp.mix.width * 0.6 : 0.15);
          o.connect(f).connect(g).connect(p).connect(d);
          o.start(t);
          o.stop(t + len + 0.6);
        }
    },
    pluck(t, v, d, note) {
      const up = amped() && S.amp.level >= 4;
      for (const [n, k] of up
        ? [
            [note, 1],
            [note + 12, 0.5],
          ]
        : [[note, 1]]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = mtof(n);
        const f = ctx.createBiquadFilter();
        f.type = "lowpass";
        f.Q.value = 3;
        f.frequency.setValueAtTime(4000, t);
        f.frequency.exponentialRampToValueAtTime(450, t + 0.22);
        const g = ctx.createGain();
        env(g, t, v * 0.15 * k, 0.32, 0.002);
        o.connect(f).connect(g).connect(d);
        o.start(t);
        o.stop(t + 0.45);
      }
    },
  };

  // The moments.
  function riser(t, len, peak = 0.09) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 2;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(6000, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + len);
    g.gain.linearRampToValueAtTime(0.0001, t + len + 0.02);
    // around the compressor, straight to the output: through it, the swell
    // squeezed the whole beat down under it (the max-out's longest and
    // loudest most of all), so the music dimmed the moment it was pressed
    s.connect(f).connect(g).connect(out);
    s.start(t);
    s.stop(t + len + 0.05);
  }
  function impact(t, lvl) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(9000, t);
    f.frequency.exponentialRampToValueAtTime(220, t + 1.3);
    const g = ctx.createGain();
    env(g, t, 0.12 + 0.03 * lvl, 1.4, 0.003);
    // around the compressor too: through it, the hit squeezed the beat
    // down for a second and a half just as each level landed
    s.connect(f).connect(g).connect(out);
    s.start(t);
    s.stop(t + 1.5);
    tone(t, "sine", 95, 36, 0.5, 0.4 + 0.06 * lvl, 1.2, comp, 0.003);
  }
  // A crash on the one: bright noise ringing out.
  function crash(t) {
    noiseHit(t, 1.6, "highpass", 5200, 0.5, 0.16, drums, 0.002);
    noiseHit(t, 0.9, "bandpass", 9000, 0.8, 0.08, verb, 0.002);
  }
  // A reverse swell into the downbeat, cut off on it.
  function reverse(t, len) {
    const s = ctx.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "highpass";
    f.frequency.setValueAtTime(2500, t);
    f.frequency.exponentialRampToValueAtTime(7000, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.14, t + len);
    g.gain.setValueAtTime(0.0001, t + len + 0.005);
    s.connect(f).connect(g).connect(comp);
    g.connect(verb);
    s.start(t);
    s.stop(t + len + 0.02);
  }
  // The mix thins (a high-pass climbing) through the bar, and opens on the one.
  function sweepUp(t, len) {
    const f = sweep.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(10, t);
    f.setValueAtTime(10, t + len * 0.25);
    f.exponentialRampToValueAtTime(650, t + len - 0.01);
    f.setValueAtTime(10, t + len);
  }

  function trigger(id, t, cell, bar, s, len) {
    const harmony = amped() ? S.amp.harmony : null;
    const chord = A().chordAt(harmony, bar, s);
    const note =
      MELODIC.has(role(id)) || id === "tom"
        ? A().noteFor(id, cell, harmony, bar, s)
        : 0;
    VOICE[id](t, cell.vel, channel(id).g, note, chord.notes, len);
  }
  function preview(id, s) {
    if (!ensureAudio()) return;
    trigger(
      id,
      ctx.currentTime + 0.01,
      { vel: 0.85 },
      0,
      s ?? 0,
      stepDur() * 4,
    );
  }

  // ---------------------------------------------------------------------------
  // The clock
  let nextTime = 0,
    timer = 0;
  function start() {
    if (!S || S.playing || !ensureAudio()) return;
    S.playing = true;
    S.ending = false;
    setMode();
    S.step = 0;
    S.bar = 0;
    nextTime = ctx.currentTime + 0.06;
    loop();
    el("play").classList.remove("nudge");
    el("play").innerHTML = PAUSE_ICON;
    el("play").setAttribute("aria-label", "Pause");
  }
  function stop() {
    if (!S) return;
    S.playing = false;
    clearTimeout(timer);
    S.shownStep = -1;
    paint();
    if (root) {
      el("play").innerHTML = PLAY_ICON;
      el("play").setAttribute("aria-label", "Play");
    }
  }
  function loop() {
    if (!S?.playing) return;
    while (nextTime < ctx.currentTime + 0.12) {
      if (S.step === 0 && S.land && nextTime > S.land.at - 0.02) {
        const { go } = S.land;
        S.land = null;
        go(nextTime);
      }
      if (S.step === 0 && S.endAt && nextTime > S.endAt - 0.02) {
        S.endAt = 0;
        lastHit(nextTime);
        return;
      }
      scheduleStep(S.step, S.bar, nextTime);
      nextTime += stepDur();
      S.step++;
      if (S.step === STEPS) {
        S.step = 0;
        S.bar = (S.bar + 1) % (amped() ? 4 : 1);
      }
    }
    timer = setTimeout(loop, 25);
  }
  function currentRows(bar) {
    if (amped()) return S.amp.bars[bar];
    return S.rows.map((r) => ({
      id: r.id,
      cells: r.steps.map((on) => (on ? { vel: 0.85, src: "you" } : null)),
    }));
  }
  const played = [];
  function scheduleStep(s, bar, t) {
    if (!amped()) bar = 0;
    const a = amped();
    const swing = a ? S.amp.swing * stepDur() : 0;
    let kicked = false,
      ticked = false;
    const hits = [];
    for (const row of currentRows(bar)) {
      const c = row.cells[s];
      if (!c) continue;
      const tt = Math.max(
        ctx.currentTime,
        t + (s % 2 === 1 ? swing : 0) + (c.nudge ?? 0) * stepDur(),
      );
      const r = role(row.id);
      const len = r === "pad" ? stepDur() * (a ? 16 : 4) : stepDur() * 2;
      trigger(row.id, tt, c, bar, s, len);
      hits.push({ id: row.id, vel: c.vel });
      if (c.roll)
        trigger(
          row.id,
          tt + stepDur() / 2,
          { ...c, vel: c.vel * 0.7 },
          bar,
          s,
          len,
        );
      if (r === "kick") kicked = true;
      if (r === "hat" || r === "open" || r === "shaker") ticked = true;
      played.push({ row: row.id, step: s, bar, by: c.src, at: t });
      if (played.length > 400) played.splice(0, 100);
    }
    if (a)
      for (const f of S.amp.fx) {
        if (f.bar !== bar || f.step !== s) continue;
        const L = stepDur() * 16;
        if (f.kind === "riser") riser(t, L, 0.06 + 0.015 * S.amp.level);
        else if (f.kind === "impact") impact(t, 2);
        else if (f.kind === "crash") crash(t);
        else if (f.kind === "reverse") reverse(t, stepDur() * (STEPS - s));
        else if (f.kind === "sweep") sweepUp(t, L);
      }
    const delayMs = Math.max(0, (t - ctx.currentTime) * 1000);
    setTimeout(() => {
      if (!S?.playing) return;
      S.shownStep = s;
      S.shownBar = bar;
      paint();
      const pulse = (sel, cls) =>
        $$(sel).forEach((o) => {
          o.classList.add(cls);
          setTimeout(() => o.classList.remove(cls), 100);
        });
      W()?.beat(hits, a, s === 0 && bar === 0);
      if (kicked) {
        pulse(".tower", "bump");
        if (S.amp) pulse('[data-bm="amp"]', "thump");
        BeatBot.kick();
        W()?.kick();
      }
      if (ticked) pulse(".tower", "tick");
    }, delayMs);
  }

  // ---------------------------------------------------------------------------
  // The grid
  function displayRows() {
    if (amped())
      return S.amp.rows.map((r, i) => ({ id: r.id, added: r.added, i }));
    return S.rows.map((r, i) => ({ id: r.id, added: false, i }));
  }
  function buildGrid() {
    if (swipe()) swipe().keep(layGrid);
    else layGrid();
  }
  function layGrid() {
    const g = el("grid");
    if (!g) return;
    g.innerHTML = "";
    g.classList.toggle("dense", displayRows().length > 8);
    for (const r of displayRows()) {
      const I = INSTR()[r.id];
      const row = document.createElement("div");
      row.className = `row${S.newRows.has(r.id) ? " new" : ""}`;
      row.style.setProperty("--c", I.color);
      row.innerHTML =
        `<div class="label"><span class="dot"></span><span class="name">${I.name}</span>` +
        (r.added ? `<span class="tag">new</span>` : "") +
        (!amped() && S.rows.length > 1 && S.stage !== "tap" && !S.final
          ? `<button class="x" aria-label="Remove ${I.name}" data-remove="${r.i}">×</button>`
          : "") +
        `</div><div class="steps">` +
        [0, 1, 2, 3]
          .map(
            (q) =>
              `<div class="beatgroup">` +
              [0, 1, 2, 3]
                .map((k) => {
                  const s = q * 4 + k;
                  return `<button class="cell${k === 0 ? " beat" : ""}" data-r="${r.i}" data-s="${s}" aria-label="${I.name}, step ${s + 1}"></button>`;
                })
                .join("") +
              `</div>`,
          )
          .join("") +
        `</div>`;
      g.appendChild(row);
    }
    S.newRows.clear();
    paint();
    fit();
    placeHand();
    W()?.layout();
  }
  // The console fits the screen, at the most rows it can have: eight square
  // rows (past eight they flatten, and thirteen take less room), the header,
  // and Amplify at its biggest. On a short screen (a MacBook Air), the pads
  // get smaller and the console narrower, so nothing goes off the bottom.
  // The width it would have anyway is the most.
  const AMP_ROOM = 150,
    BOTTOM = 22,
    TILT_ROOM = 0.035;
  function fit() {
    const m = $(".maker"),
      g = el("grid"),
      steps = $(".grid .steps"),
      cell = $(".grid .cell");
    if (!root || !m || !g || !steps || !cell) return;
    m.style.flexBasis = m.style.maxWidth = g.style.minWidth = "";
    const H = root.clientHeight;
    const top =
      m.getBoundingClientRect().top -
      root.getBoundingClientRect().top +
      root.scrollTop;
    if (swipe()) return fitSwiped(top);
    const amp = $(".amp-row");
    const other =
      m.offsetHeight -
      g.offsetHeight +
      Math.max(0, AMP_ROOM - (amp?.offsetHeight ?? 0));
    const cw = Math.max(
      16,
      (H * (1 - TILT_ROOM) - top - other - BOTTOM - 7 * 7) / 8,
    );
    const chrome = m.offsetWidth - steps.offsetWidth,
      gaps = steps.offsetWidth - 16 * cell.offsetWidth;
    const mw = Math.floor(chrome + gaps + 16 * cw);
    if (mw >= m.offsetWidth) return;
    m.style.flexBasis = m.style.maxWidth = `${mw}px`;
    g.style.minWidth = "0";
  }
  /** On a phone: the pads' height is what the rest of the console leaves. */
  function fitSwiped(top) {
    const inset = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--scene-safe-area-inset-bottom",
      ),
    );
    const other = $(".maker").offsetHeight - el("grid-wrap").offsetHeight;
    swipe().fit(root.clientHeight - top - other - (inset || 0) - 12);
  }
  function paint() {
    // (an arrangement about to land isn't shown till it does)
    if (!root || !S || S.held) return;
    const a = amped();
    const bar = a ? (S.playing ? S.shownBar : 0) : 0;
    const rows = currentRows(bar);
    $$(".grid .cell").forEach((c) => {
      const ri = +c.dataset.r,
        s = +c.dataset.s;
      const cell = rows[ri]?.cells[s];
      let cls = `cell${s % 4 === 0 ? " beat" : ""}`;
      if (cell) {
        cls += " on";
        if (a && cell.src === "agent") cls += " mine";
        if (cell.vel < 0.4) cls += " soft";
      }
      if (S.playing && s === S.shownStep) cls += " now";
      if (S.stage === "tap" && totalHits() === 0 && ri === 0 && s === 0)
        cls += " hint";
      if (c.className !== cls) c.className = cls;
      const roll = !!cell?.roll;
      if (roll !== !!c.firstChild)
        c.innerHTML = roll ? '<span class="roll"><i></i><i></i></span>' : "";
    });
    swipe()?.paint(
      displayRows().map((r) => ({
        color: INSTR()[r.id].color,
        on: Array.from({ length: STEPS }, (_, s) => !!rows[r.i]?.cells[s]),
      })),
      S.playing ? S.shownStep : -1,
    );
    $$('[data-bm="bars"] i').forEach((d, i) => {
      d.classList.toggle("now", a && i === bar);
    });
    W()?.paint();
  }
  function placeHand() {
    $(".hand")?.remove();
    if (S.stage !== "tap" || totalHits() > 0) return;
    const cell = $('.grid .cell[data-r="0"][data-s="0"]');
    if (!cell) return;
    // On the console itself, over the pads: in the pads' own box, which
    // scrolls sideways, all but its fingertip was cut off.
    const face = $(".maker > .in");
    let x = cell.offsetWidth * 0.35,
      y = cell.offsetHeight * 0.35;
    for (let n = cell; n && n !== face; n = n.offsetParent) {
      x += n.offsetLeft;
      y += n.offsetTop;
    }
    const hand = document.createElement("div");
    hand.className = "hand";
    hand.innerHTML = HAND;
    hand.style.left = `${x}px`;
    hand.style.top = `${y}px`;
    face.appendChild(hand);
  }

  const canAmp = () =>
    !!S &&
    !S.final &&
    (S.stage === "ready" ||
      (S.stage === "amped" && !!S.amp && S.amp.level < LEVELS));
  function updateUnder() {
    if (!root) return;
    const n = S.rows.length;
    el("add").classList.toggle(
      "on",
      S.stage !== "tap" && S.stage !== "picking" && n < MAX_ROWS && !S.final,
    );
    el("count").textContent =
      S.stage === "tap" || S.amp ? "" : `${n} of ${MAX_ROWS} rows`;
    el("ab").classList.toggle("on", !!S.amp && !S.final);
    el("bars").classList.toggle("on", amped());
    $$('[data-bm="ab"] button').forEach((b) => {
      b.classList.toggle("sel", b.dataset.view === S.view);
    });
    const lvl = S.amp?.level ?? 0;
    const btn = el("amp");
    const show = canAmp() || S.busy;
    if (show && !btn.classList.contains("on")) {
      btn.classList.remove("enter");
      void btn.offsetWidth;
      btn.classList.add("enter");
      later(() => btn.classList.remove("enter"), 650);
    }
    btn.classList.toggle("on", show);
    btn.disabled = S.busy;
    // (before the last press, the look to match)
    btn.dataset.lvl = lvl ? LEVELS - 1 : 0;
    btn.querySelector(".amp-label").textContent = S.busy
      ? "Amplifying…"
      : (AMP_LABELS[A().PRESSES.indexOf(lvl) + 1] ?? AMP_LABELS[0]);
    $(".maker").dataset.lvl = lvl;
    fit();
    W()?.layout();
  }

  // ---------------------------------------------------------------------------
  // The steps of the experience
  let readyT = 0;
  function progress() {
    const hits = totalHits();
    if (S.stage === "tap") {
      if (hits >= 3) {
        S.stage = "picking";
        // (on a phone the pads show that they slide first)
        later(
          () =>
            later(() => {
              say(opts.lines.add);
              later(openPicker, 1300);
            }, swipe()?.hint() ?? 0),
          600,
        );
      }
      return;
    }
    if (S.stage === "fill") {
      // Amplify as soon as there's any beat: a hit in a second row, or a few kicks.
      const filled = S.rows.filter((r) => count(r.steps) > 0).length;
      clearTimeout(readyT);
      if (filled >= 2 || hits >= 5)
        readyT = later(() => {
          if (S?.stage !== "fill") return;
          S.stage = "ready";
          updateUnder();
        }, 700);
    }
  }

  /** A row Amplify brought, tapped: it becomes theirs, with the steps it
   * plays in the bar on show, after their own rows. Null if it isn't one,
   * or there's no room. */
  function adopt(ri) {
    if (!amped() || S.rows.length >= MAX_ROWS) return null;
    const shown = S.amp.rows[ri];
    if (!shown?.added) return null;
    const bar = S.playing ? S.shownBar : 0;
    const cells = S.amp.bars[bar]?.find((r) => r.id === shown.id)?.cells;
    const row = {
      id: shown.id,
      steps: Array.from({ length: STEPS }, (_, i) => !!cells?.[i]),
    };
    S.rows.push(row);
    return row;
  }

  function tapCell(ri, s) {
    ensureAudio();
    if (S.busy || S.final) return;
    let row = S.rows[ri];
    if (!row) {
      row = adopt(ri);
      if (!row) return;
      ri = S.rows.length - 1; // where it is once the grid is built again
    }
    S.lastTap = performance.now();
    row.steps[s] = !row.steps[s];
    if (S.amp) {
      // Changed after Amplify: the amplified version follows, with the same recipe.
      S.amp = A().build(S.rows, S.recipe);
      setMode();
      buildGrid();
    }
    if (row.steps[s] && !S.playing) preview(row.id, s);
    if (row.steps[s]) {
      const c = $(
        `.grid .cell[data-r="${ri}"][data-s="${s}"]`,
      )?.getBoundingClientRect();
      if (c)
        W()?.bomb(
          INSTR()[row.id].color,
          0.45,
          (c.left + c.width / 2) / innerWidth,
          (c.top + c.height / 2) / innerHeight,
        );
    }
    if (!S.playing) start();
    progress();
    paint();
    placeHand();
    updateUnder();
  }

  // ---------------------------------------------------------------------------
  // Picking instruments
  let picked = new Set();
  function openPicker() {
    if (!root || S.final) return;
    picked = new Set();
    const room = MAX_ROWS - S.rows.length;
    const have = new Set(S.rows.map((r) => r.id));
    const groups = {};
    for (const [id, I] of Object.entries(INSTR())) {
      const ids = groups[I.group] ?? [];
      groups[I.group] = ids;
      ids.push(id);
    }
    el("groups").innerHTML = Object.entries(groups)
      .map(
        ([g, ids]) =>
          `<div class="group"><h4>${g}</h4><div class="tiles">${ids
            .map(
              (id) =>
                `<button class="tile${have.has(id) ? " have" : ""}" data-id="${id}" style="--c:${INSTR()[id].color}" ${have.has(id) ? 'aria-disabled="true"' : ""}><span class="dot"></span>${INSTR()[id].name}</button>`,
            )
            .join("")}</div></div>`,
      )
      .join("");
    refreshPicker(room);
    el("scrim").classList.add("on");
    el("picker").classList.add("on");
    el("picker").setAttribute("aria-hidden", "false");
    updateUnder();
  }
  function refreshPicker(room = MAX_ROWS - S.rows.length) {
    const left = room - picked.size;
    el("left").textContent = picked.size
      ? `${picked.size} picked. ${left > 0 ? `Room for ${left} more.` : "That's the most a beat can hold."}`
      : `Tap to hear them, and pick as many as you like (room for ${room}).`;
    $$(".tile").forEach((t) => {
      if (t.classList.contains("have")) return;
      t.classList.toggle("sel", picked.has(t.dataset.id));
      t.disabled = !picked.has(t.dataset.id) && left <= 0;
    });
    el("pick-add").disabled = picked.size === 0;
    el("pick-add").textContent = picked.size
      ? `Add ${picked.size} row${picked.size > 1 ? "s" : ""}`
      : "Add";
  }
  function closePicker() {
    if (!root) return;
    el("scrim").classList.remove("on");
    el("picker").classList.remove("on");
    el("picker").setAttribute("aria-hidden", "true");
  }
  function addPicked() {
    const firstTime = S.stage === "picking";
    for (const id of picked) {
      S.rows.push({ id, steps: blank() });
      S.newRows.add(id);
    }
    S.lastTap = performance.now();
    closePicker();
    if (firstTime) S.stage = "fill";
    if (S.amp) S.amp = A().build(S.rows, S.recipe);
    buildGrid();
    updateUnder();
    if (picked.size) {
      swipe()?.more();
      swipe()?.reveal(S.rows.length - 1);
    }
    progress();
  }

  // ---------------------------------------------------------------------------
  // Amplify: the agent's. The press sends their beat; the riser plays while
  // it answers with the next level's recipe; the arrangement drops in.
  const rowsJson = () =>
    S.rows.map((r) => ({
      id: r.id,
      cells: r.steps.map((on) => (on ? "y" : ".")).join(""),
    }));
  let waiting = null; // { recipe }
  const bar = () => stepDur() * STEPS;
  // The music's clock while it plays; the page's when there's no sound.
  const ticking = () => !!S?.playing && ctx?.state === "running";
  const clock = () => (ticking() ? ctx.currentTime : performance.now() / 1000);
  /** Till t, or till the clock t was read from is no longer the one in use. */
  const until = async (t) => {
    const me = root,
      live = ticking();
    while (root === me && ticking() === live && clock() < t)
      await sleep(Math.max(4, Math.min(50, (t - clock()) * 1000)));
  };
  async function amplify() {
    if (!S || S.busy || !canAmp()) return;
    ensureAudio();
    const me = root;
    const level = A().nextLevel(S.amp?.level ?? 0);
    const last = level === LEVELS;
    S.busy = true;
    S.lastTap = performance.now();
    if (last) S.final = true;
    updateUnder();
    el("grid-wrap").classList.add("scan");
    halo.start();
    W()?.listen(true);
    if (!S.playing) start();
    for (let i = 0; i < 10 && ctx && !ticking(); i++) await sleep(30);
    if (root !== me) return;
    // It lands on a downbeat, with time for the robot's flight before it.
    const t0 = performance.now(),
      least = last ? 2.1 : 1.8;
    const downbeat = (from) => {
      if (!ticking()) return from;
      let t = nextTime + ((STEPS - S.step) % STEPS) * stepDur();
      while (t < from) t += bar();
      return t;
    };
    let live = ticking(),
      at = downbeat(clock() + least);
    const swell = (to) =>
      ticking() &&
      riser(
        ctx.currentTime + 0.05,
        Math.max(0.2, to - clock() - 0.05),
        0.08 + 0.02 * level,
      );
    swell(at);
    const ms = (t) => performance.now() + (t - clock()) * 1000;
    // The agent: it says so, and out of its bubble it comes.
    const from = say(last ? opts.lines.max : opts.lines.amp, true);
    const box = $(".maker").getBoundingClientRect();
    BeatBot.fly({
      from,
      box,
      target: last ? middle : pad,
      at: ms(at),
      big: last,
    });
    if (last) BeatBot.stay(below);
    // The agent's recipe: while there's none the robot circles, a bar at a
    // time; the moves for the level on our side if it never comes.
    waiting = { recipe: null };
    E.send(opts.amplify, { rows: rowsJson(), level });
    for (;;) {
      await until(at - BeatBot.DIVE / 1000 - 0.05);
      if (root !== me || !S) return;
      // The sound started only now (or stopped): its clock and the page's
      // have nothing in common, so the landing is set again on the new one.
      if (ticking() !== live) {
        live = ticking();
        const left = least - (performance.now() - t0) / 1000;
        at = downbeat(clock() + Math.max(BeatBot.DIVE / 1000 + 0.1, left));
        BeatBot.later(ms(at));
        swell(at);
        continue;
      }
      if (waiting?.recipe || performance.now() - t0 > 6000) break;
      at += bar();
      BeatBot.later(ms(at));
      swell(at);
    }
    const recipe = waiting?.recipe ?? { level, moves: A().movesFor(level) };
    waiting = null;
    if (last)
      later(
        () => $(".maker")?.classList.add("hold"),
        Math.max(0, (at - clock()) * 1000 - BREATH_MS),
      );
    const go = (t) => {
      arrange(recipe);
      S.bar = 0;
      S.held = true;
      if (last) S.endAt = t + 4 * bar();
      if (
        ctx &&
        !S.amp.fx.some((f) => f.kind === "impact" && !f.bar && !f.step)
      )
        impact(t, level);
      const wait = ctx ? (t - ctx.currentTime) * 1000 : 0;
      // the mix changes with the downbeat, not with the last of the old bar
      later(setMode, wait - 5);
      later(() => landed(last), wait);
    };
    if (!live) {
      await until(at);
      if (root !== me || !S) return;
      // (it started during the dive: the next downbeat)
      if (ticking()) at = clock();
    }
    if (ticking()) S.land = { at, go };
    else {
      go(ctx?.currentTime ?? 0);
      if (last) finish(1500);
    }
  }
  // Where the robot's feet go: the pad it taps (their first row, the third
  // beat); the middle of the console, for the max-out; and, after that, where
  // the button was.
  const middleOf = (r, k = 0.5) => ({
    x: r.left + r.width / 2,
    y: r.top + r.height * k,
  });
  const pad = () =>
    middleOf(
      (
        swipe()?.target() ??
        $('.grid .cell[data-r="0"][data-s="8"]') ??
        root
      ).getBoundingClientRect(),
    );
  const middle = () => middleOf($(".maker").getBoundingClientRect(), 0.62);
  const below = () => {
    const r = $(".maker").getBoundingClientRect();
    return {
      x: r.left + r.width / 2,
      y: Math.min(
        innerHeight - 14,
        r.bottom + (r.bottom < innerHeight - 150 ? 130 : 0),
      ),
    };
  };
  /** It lands, on the downbeat: everything at once. */
  function landed(last) {
    if (!S || !root) return;
    const at = (last ? middle : pad)();
    if (last) {
      $(".maker").classList.remove("hold");
      splat(at.x, at.y);
      kick();
    }
    show(true);
    ringFrom(at);
  }
  // The ring from where it landed: the pads jump as it passes, and the rows
  // it brought come in with it (in deep mode the 3D pads do, console.js).
  function ringFrom({ x, y }) {
    if (calm.matches) return;
    W()?.ring(x, y);
    for (const row of $$(".row.new")) {
      const r = row.getBoundingClientRect();
      row.style.animationDelay = `${(Math.abs(r.top + r.height / 2 - y) / 1500).toFixed(2)}s`;
    }
  }
  /** Their beat, arranged by a recipe: what plays from now on. */
  function arrange(recipe) {
    S.recipe = recipe;
    S.amp = A().build(S.rows, recipe);
    S.view = "amp";
    S.stage = "amped";
  }
  /** And what it looks like (with its show, `live`, or quietly). */
  function show(live) {
    S.busy = false;
    S.held = false;
    S.landedAt = performance.now();
    el("grid-wrap")?.classList.remove("scan");
    S.newRows = new Set(
      live ? S.amp.rows.filter((r) => r.added).map((r) => r.id) : [],
    );
    buildGrid();
    updateUnder();
    swipe()?.more();
    W()?.listen(false);
    W()?.level(S.amp.level, S.final, live);
    if (live) {
      halo.drop();
      W()?.drop(
        S.amp.rows.map((r) => INSTR()[r.id].color),
        S.amp.level,
        S.final,
      );
    }
  }

  // Before the max-out lands: a held breath, for the eyes only (the
  // console dims and draws in). The music isn't turned down: any dip there
  // heard as the max-out going quiet.
  const BREATH_MS = 520;
  // As it lands: a flash of light over the console and a kick of the whole
  // of it, out and back.
  function kick() {
    const m = $(".maker");
    if (!m) return;
    const f = document.createElement("div");
    f.className = "bm-flash";
    m.appendChild(f);
    m.classList.remove("kick");
    void m.offsetWidth;
    m.classList.add("kick");
    later(() => f.remove(), 1200);
    later(() => m.classList.remove("kick"), 900);
  }

  // The last press: a splat of colour bursts from where the robot lands (x, y
  // in the window), the button goes with it, and the whole
  // console becomes colour under the pads.
  function splat(x, y) {
    const m = $(".maker"),
      b = el("amp");
    const mr = m.getBoundingClientRect();
    const cx = x - mr.left,
      cy = y - mr.top;
    b.classList.add("burst");
    W()?.splat(x, y);
    if (root.classList.contains("deep")) {
      later(() => m.classList.add("finale"), 260);
      return;
    }
    const blob = (R, lobes) => {
      const pts = Array.from({ length: lobes }, (_, i) => {
        const a = (i / lobes) * Math.PI * 2,
          r =
            R * (i % 2 ? 0.7 + Math.random() * 0.25 : 1 + Math.random() * 0.45);
        return [Math.cos(a) * r, Math.sin(a) * r];
      });
      const mid = (p, q) =>
        `${((p[0] + q[0]) / 2).toFixed(1)},${((p[1] + q[1]) / 2).toFixed(1)}`;
      return (
        `M${mid(pts[lobes - 1], pts[0])} ` +
        pts
          .map(
            (p, i) =>
              `Q${p[0].toFixed(1)},${p[1].toFixed(1)} ${mid(p, pts[(i + 1) % lobes])}`,
          )
          .join(" ") +
        " Z"
      );
    };
    const drops = Array.from({ length: 22 }, () => {
      const a = Math.random() * Math.PI * 2,
        d = 190 + Math.random() * 240,
        r = 6 + Math.random() * 22;
      return `<circle cx="${(Math.cos(a) * d).toFixed(1)}" cy="${(Math.sin(a) * d).toFixed(1)}" r="${r.toFixed(1)}" fill="${HALO_COLORS[Math.floor(Math.random() * HALO_COLORS.length)]}"/>`;
    }).join("");
    const s = document.createElement("div");
    s.className = "splat";
    s.style.left = `${cx}px`;
    s.style.top = `${cy}px`;
    s.innerHTML = `<svg viewBox="-450 -450 900 900" width="900" height="900" aria-hidden="true">
      <path d="${blob(210, 22)}" fill="#ff7fd0"/>
      <path d="${blob(165, 18)}" fill="url(#bm-holo)"/>
      <path d="${blob(95, 14)}" fill="#5fe6ff" opacity="0.9"/>${drops}</svg>`;
    m.appendChild(s);
    later(() => m.classList.add("finale"), 260);
    later(() => s.remove(), 1800);
  }

  // The end: the finished beat plays once through, its four bars, and the
  // last of them, which builds, ends on one big hit on the next downbeat. It
  // rings out ("That is the end") into the way back to the blob's world.
  function lastHit(t) {
    const chord = S.amp.harmony[0][0];
    const top = out.gain.value;
    trigger("kick", t, { vel: 1 }, 0, 0, stepDur());
    VOICE.clap(t, 0.9, channel("clap").g);
    crash(t);
    impact(t, LEVELS);
    tone(t, "sine", mtof(chord.root - 12), 0, 0, 0.6, 2.4, comp, 0.004);
    for (const n of [
      chord.root,
      ...chord.notes,
      ...chord.notes.map((v) => v + 12),
    ])
      for (const det of [-7, 7]) {
        const o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = mtof(n);
        o.detune.value = det;
        const f = ctx.createBiquadFilter();
        f.type = "lowpass";
        f.frequency.setValueAtTime(5200, t);
        f.frequency.exponentialRampToValueAtTime(420, t + 2.2);
        const g = ctx.createGain();
        // struck, then held, fading slowly
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.055, t + 0.006);
        g.gain.exponentialRampToValueAtTime(0.02, t + 1.6);
        g.gain.exponentialRampToValueAtTime(0.0001, t + RING);
        o.connect(f).connect(g).connect(channel("keys").g);
        o.start(t);
        o.stop(t + RING);
      }
    S.ending = true;
    out.gain.cancelScheduledValues(ctx.currentTime);
    out.gain.setValueAtTime(top, t + 2);
    out.gain.linearRampToValueAtTime(0.0001, t + RING);
    const wait = (t - ctx.currentTime) * 1000;
    later(() => {
      if (!S) return;
      S.shownStep = -1;
      paint();
      kick();
      BeatBot.kick();
      W()?.kick();
      W()?.drop(
        S.amp.rows.map((r) => INSTR()[r.id].color),
        LEVELS,
        true,
      );
    }, wait);
    later(() => say(opts.lines.end), wait + 350);
    finish(wait + 500);
  }
  const RING = 4.6; // s, the last hit ringing out
  function finish(ms) {
    later(() => {
      stop();
      $(".maker")?.classList.add("done");
      W()?.ended();
      later(() => E.send(opts.done, { rows: rowsJson() }), 1600);
    }, ms);
  }

  // ---------------------------------------------------------------------------
  // How long they play: a nudge once ("Want me to max it out?") after a minute with no
  // tap or two minutes in; at three minutes the agent presses it for them,
  // until the finale.
  let watchT = 0;
  function watch() {
    clearInterval(watchT);
    watchT = setInterval(() => {
      if (!S || !opts || S.final || E.replaying()) return;
      const now = performance.now(),
        p = opts.play;
      const since = (now - S.opened) / 1000,
        idle = (now - S.lastTap) / 1000;
      if (
        !S.nudged &&
        S.amp &&
        canAmp() &&
        (idle >= p.idle || since >= p.nudge)
      ) {
        S.nudged = true;
        say(opts.lines.nudge);
        el("amp").classList.add("enter");
        later(() => el("amp")?.classList.remove("enter"), 650);
      }
      if (since >= p.finale && !S.busy && now - S.landedAt > 8000) {
        S.auto = true;
        if (S.stage !== "amped") {
          if (!totalHits())
            S.rows[0].steps = S.rows[0].steps.map((_, i) => i % 4 === 0);
          closePicker();
          S.stage = "ready";
        }
        amplify();
      }
    }, 1000);
  }

  // ---------------------------------------------------------------------------
  // Volume: the slider (0 to 100) on a squared curve so the low end is usable;
  // the speaker mutes and unmutes. Remembered in this browser if it can be.
  const vol = { level: 80, before: 80 };
  try {
    const v = localStorage.getItem("welcome.beat.volume");
    if (v !== null && +v >= 0 && +v <= 100) vol.level = +v;
  } catch {}
  // The beatmaker has its sound, though the rest of the experience is
  // silent.
  function volCurve(v) {
    return (v / 100) ** 2 * 1.4;
  }
  function setVolume(v) {
    vol.level = Math.round(Math.max(0, Math.min(100, v)));
    if (vol.level > 0) vol.before = vol.level;
    if (root) {
      const r = el("vol-range");
      r.value = vol.level;
      r.style.setProperty("--v", `${vol.level}%`);
      el("vol").dataset.level = vol.level === 0 ? 0 : vol.level < 50 ? 1 : 2;
      el("vol-btn").setAttribute(
        "aria-label",
        vol.level === 0 ? "Unmute" : "Mute",
      );
    }
    if (volume && ctx)
      volume.gain.setTargetAtTime(volCurve(vol.level), ctx.currentTime, 0.02);
    try {
      localStorage.setItem("welcome.beat.volume", String(vol.level));
    } catch {}
  }

  // ---------------------------------------------------------------------------
  // Up and down
  function wire() {
    el("grid").addEventListener("click", (e) => {
      const x = e.target.closest("[data-remove]");
      if (x) {
        S.rows.splice(+x.dataset.remove, 1);
        buildGrid();
        updateUnder();
        progress();
        return;
      }
      const c = e.target.closest(".cell");
      if (c) tapCell(+c.dataset.r, +c.dataset.s);
    });
    el("play").addEventListener("click", () => {
      // (not while Amplify is landing, or as the song plays out)
      if (S.busy || S.final) return;
      if (S.playing) stop();
      else start();
    });
    el("vol-range").addEventListener("input", (e) =>
      setVolume(+e.target.value),
    );
    el("vol-btn").addEventListener("click", () =>
      setVolume(vol.level === 0 ? vol.before || 80 : 0),
    );
    el("amp").addEventListener("click", () => {
      S.auto = false;
      amplify();
    });
    el("add").addEventListener("click", () => {
      ensureAudio();
      openPicker();
    });
    el("groups").addEventListener("click", (e) => {
      const t = e.target.closest(".tile");
      if (!t || t.disabled || t.classList.contains("have")) return;
      const id = t.dataset.id;
      if (picked.has(id)) picked.delete(id);
      else {
        picked.add(id);
        preview(id, 0);
      }
      refreshPicker();
    });
    el("pick-add").addEventListener("click", addPicked);
    const cancel = () => {
      closePicker();
      if (S.stage === "picking") S.stage = "fill";
      updateUnder();
    };
    el("pick-cancel").addEventListener("click", cancel);
    el("scrim").addEventListener("click", cancel);
    el("ab").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || !S.amp) return;
      S.view = b.dataset.view;
      if (!amped()) S.bar = 0;
      setMode();
      buildGrid();
      updateUnder();
    });
    $$(".tower").forEach((t) => {
      t.innerHTML = TOWER;
    });
  }
  const onResize = () => {
    if (root) {
      fit();
      placeHand();
      W()?.layout();
    }
  };

  function open(o) {
    if (root) close(true);
    opts = {
      intro: o.intro !== false,
      done: E.is.string(o.done) ? o.done : "part.beat.done",
      amplify: E.is.string(o.amplify) ? o.amplify : "part.beat.amplify",
      lines: {
        start: "",
        add: "",
        amp: "",
        max: "",
        nudge: "",
        end: "",
        ...(o.lines || {}),
      },
      play: { idle: 60, nudge: 120, finale: 180, ...(o.play || {}) },
    };
    opts.free = o.free === true;
    S = fresh();
    // A beat to start from (played again: theirs from the welcome).
    const start = rowsFrom(o.rows);
    if (start) {
      S.rows = start;
      S.stage = totalHits() ? "ready" : "tap";
    }
    root = document.createElement("div");
    root.className = "bm";
    root.innerHTML = PAGE;
    document.getElementById("room").appendChild(root);
    window.BeatSwipe?.mount(root, HAND);
    wire();
    halo.mount();
    // (its gradients by names of their own: the bubble's face isn't always
    // there to lend them)
    BeatBot.mount(root, SPEAKER_FACE.replace(/\bbm-/g, "bot-"));
    setVolume(vol.level);
    buildGrid();
    updateUnder();
    addEventListener("resize", onResize);
    // The onboarding's music gives way to the beat.
    if (!E.replaying() && AE()?.current && !AE().current.stopped) AE().stop(2);
    const replay = E.replaying();
    const me = root;
    const arrive = () => {
      if (root !== me || !S) return;
      // The page's console slides up into place: the 3D one under it reads
      // where it is while it moves, and once more where it lands (with the
      // intro, the slide came after the console's first reading, and the 3D
      // keys sat 18 px under the pads).
      const app = $(".app");
      app?.classList.remove("arriving");
      W()?.appear();
      W()?.layout();
      app?.addEventListener("transitionend", () => W()?.layout(), {
        once: true,
      });
      S.opened = performance.now();
      S.lastTap = S.opened;
      if (!opts.free) watch();
    };
    // "Press some pads!" as the pads come in, before they can tap one, so
    // it never comes after they've already pressed a few.
    const ask = () => {
      if (!replay && root === me && S && totalHits() === 0 && S.stage === "tap")
        say(opts.lines.start);
    };
    // The world needs three.js, which unpacks in the background: wait for it
    // a little (the page stays hidden meanwhile), or go on flat.
    (async () => {
      if (!window.THREE && window.THREE_READY)
        await Promise.race([window.THREE_READY, sleep(3000)]);
      if (root !== me) return;
      const world = W()?.open(root, {
        intro: opts.intro && !replay && !calm.matches,
      });
      if (world?.intro)
        world.intro.then(() => {
          ask();
          arrive();
        });
      else {
        ask();
        arrive();
      }
    })();
    try {
      ensureAudio();
    } catch {}
  }

  function close(now = false) {
    clearInterval(watchT);
    for (const t of timers) clearTimeout(t);
    timers.clear();
    waiting = null;
    // The last hit rings on into the waves; anything else stops.
    const ringing = !!S?.ending && !now;
    stop();
    if (out && ctx && !ringing) {
      out.gain.cancelScheduledValues(ctx.currentTime);
      out.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.2);
    }
    const gone = root;
    removeEventListener("resize", onResize);
    halo.unmount();
    window.BeatSwipe?.unmount();
    root = null;
    S = null;
    if (!gone) return;
    gone.classList.add("leaving");
    BeatBot.away(0);
    W()
      ?.close(now)
      .then(() => {
        gone.remove();
        if (!root) BeatBot.unmount();
      });
    if (now || !W()) {
      gone.remove();
      BeatBot.unmount();
    }
    // A fresh mix for next time (its channels are tied to this one's rows).
    teardownAudio(ringing ? RING * 1000 : 900);
  }

  E.ops["beat.open"] = (o) => {
    return open(o || {});
  };
  // A beat from an op's rows ([{ id, cells: "y..." }]), or null.
  function rowsFrom(list) {
    if (!Array.isArray(list)) return null;
    const key = list
      .filter((r) => r && E.is.string(r.id) && E.is.string(r.cells))
      .map((r) => `${r.id}:${r.cells}`)
      .join("|");
    return rowsFromKey(key);
  }
  // Their beat from a `beat.amp` key ("kick:y...y...|conga:..y....."), or
  // null if it isn't one.
  function rowsFromKey(key) {
    if (!E.is.string(key) || !key) return null;
    const rows = [];
    for (const part of key.split("|")) {
      const [id, cells] = part.split(":");
      if (!INSTR()[id] || rows.some((r) => r.id === id)) return null;
      if (!/^[y.]+$/.test(cells ?? "") || cells.length !== STEPS) return null;
      rows.push({ id, steps: [...cells].map((c) => c === "y") });
    }
    return rows.length && rows.length <= MAX_ROWS ? rows : null;
  }
  E.ops["beat.amp"] = ({ recipe, key } = {}) => {
    if (
      !S ||
      !recipe ||
      !E.is.number(recipe.level) ||
      !Array.isArray(recipe.moves)
    )
      return;
    const r = {
      level: Math.max(1, Math.min(LEVELS, recipe.level)),
      moves: recipe.moves.map(String),
    };
    if (waiting) {
      waiting.recipe = r;
      return;
    }
    // Replayed (a reopened chat): their beat and the level as they were,
    // quietly.
    if (E.replaying() && r.level > (S.amp?.level ?? 0)) {
      const rows = rowsFromKey(key);
      if (rows) S.rows = rows;
      S.replayed = true;
      if (r.level === LEVELS) {
        S.final = true;
        $(".maker")?.classList.add("finale", "done");
      }
      arrange(r);
      setMode();
      show(false);
    }
  };
  E.ops["beat.close"] = () => {
    close(E.replaying());
    window.Reel?.near();
  };
  // Reopened with the beatmaker up. If the song was playing out, it's over:
  // the agent hears so (its music needs a tap the reopened page hasn't had).
  // Otherwise, an amplified beat waits on Play, which pulses until pressed.
  E.whenLive.push(() => {
    if (!S?.replayed || !root || !opts) return;
    S.replayed = false;
    if (S.final) {
      if (!E.echoed?.has(opts.done)) finish(0);
      return;
    }
    if (S.amp && !S.playing) el("play")?.classList.add("nudge");
  });

  // For tests and for finding problems in a browser.
  window.Beat = {
    get state() {
      if (!S) return null;
      return {
        rows: S.rows.map((r) => ({
          id: r.id,
          cells: r.steps.map((on) => (on ? "y" : ".")).join(""),
        })),
        stage: S.stage,
        level: S.amp?.level ?? 0,
        final: S.final,
        busy: S.busy,
        playing: S.playing,
        view: S.view,
        rowsShown: displayRows().map((r) => r.id),
        volume: vol.level,
        deep: !!root?.classList.contains("deep"),
      };
    },
    get lines() {
      return lines.slice();
    },
    get played() {
      return played.slice();
    },
    get audio() {
      return ctx?.state ?? null;
    },
    get gain() {
      return out?.gain.value ?? null;
    },
    /** For the world: the console's state, as the page has it. */
    get S() {
      return S;
    },
    get root() {
      return root;
    },
  };
})();
