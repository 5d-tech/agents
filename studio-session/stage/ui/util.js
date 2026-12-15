// Small helpers the studio UI shares: DOM building, track colours, ids, and
// the music facts the editors need.
(() => {
  const S = window.S;

  // The phone layout: a touch
  // screen whose shorter side is under 768px, held either way. A narrow
  // window with a mouse keeps the desktop studio (or its small-screen note).
  // Decided once, when the scene opens; `html.phone` scopes every phone rule
  // in studio.css, so the desktop studio is untouched.
  S.phone = matchMedia(
    "(pointer: coarse) and (max-width: 767px), (pointer: coarse) and (max-height: 767px)",
  ).matches;
  document.documentElement.classList.toggle("phone", S.phone);

  // Where the studio's visible area ends: the window's height less the part
  // Agency's chat bar covers (its safe-area inset, Portal.md "Safe area";
  // 0 on a host that sends none). Floating notes keep above it.
  S.viewBottom = () =>
    innerHeight -
    (parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        "--scene-safe-area-inset-bottom",
      ),
    ) || 0);

  // h("div", { class: "x", text: "hi", onclick: fn, style: { color: "red" } }, child…)
  S.h = (tag, props = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "style") {
        for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
      } else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    }
    el.append(...kids.flat().filter((x) => x !== null && x !== undefined));
    return el;
  };

  // Each instrument its own colour: the theme's drum colour turned around
  // the colour wheel by the golden angle per track, so neighbours never look
  // alike and every colour keeps the theme's lightness and strength.
  S.trackColor = (t) => {
    const i = Math.max(
      0,
      S.beat.tracks.findIndex((x) => x.id === t.id),
    );
    return i === 0
      ? "var(--drums)"
      : `oklch(from var(--drums) l c calc(h + ${(i * 137.5) % 360}))`;
  };

  // A track id no track has yet, from its name plus a few random characters
  // (so a pasted copy never collides with one the harness made).
  S.newId = (name) => {
    const base =
      String(name)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 24) || "track";
    let id;
    do id = `${base}-${Math.random().toString(36).slice(2, 6)}`;
    while (S.beat.tracks.some((t) => t.id === id));
    return id;
  };

  const NAMES = [
    "C",
    "C#",
    "D",
    "D#",
    "E",
    "F",
    "F#",
    "G",
    "G#",
    "A",
    "A#",
    "B",
  ];
  S.NOTE_NAMES = NAMES;
  // MIDI 60 → "C4".
  S.noteName = (p) => `${NAMES[p % 12]}${Math.floor(p / 12) - 1}`;
  S.isBlack = (p) => [1, 3, 6, 8, 10].includes(p % 12);

  const SCALE_STEPS = {
    major: [0, 2, 4, 5, 7, 9, 11],
    minor: [0, 2, 3, 5, 7, 8, 10],
    dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10],
    mixolydian: [0, 2, 4, 5, 7, 9, 10],
    harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
    pentatonicMinor: [0, 3, 5, 7, 10],
    pentatonicMajor: [0, 2, 4, 7, 9],
    blues: [0, 3, 5, 6, 7, 10],
  };
  // Pitch classes (0..11) of the beat's key, for tinting the piano roll.
  S.scaleClasses = () => {
    const root = NAMES.indexOf(S.beat.root);
    return (SCALE_STEPS[S.beat.scale] || SCALE_STEPS.minor).map(
      (n) => (n + root) % 12,
    );
  };

  // Lever names the way a person would say them.
  S.LEVER_LABEL = {
    volume: "Volume",
    pan: "Pan",
    reverb: "Reverb",
    delay: "Echo",
    eqLow: "Bass",
    eqMid: "Mids",
    eqHigh: "Treble",
    filter: "Filter",
    drive: "Drive",
    comp: "Squash",
  };

  // Hold off redrawing while a pointer drag is in progress, so the element
  // being dragged isn't rebuilt under the pointer; draw once it ends.
  S.hold = () => {
    S.holding = true;
    const done = () => {
      window.removeEventListener("pointerup", done);
      window.removeEventListener("pointercancel", done);
      S.holding = false;
      if (S.dirty) S.render();
    };
    window.addEventListener("pointerup", done);
    window.addEventListener("pointercancel", done);
  };

  // The views ("arrange", "editor") the person scrolled sideways by hand: the
  // playhead stops pulling them along until they press Play or click the ruler.
  S.free = new Set();
  // Calls `f` when the person scrolls `el` sideways themselves (trackpad or
  // shift+wheel, a touch drag, its scrollbar, the arrow keys), not when code
  // sets scrollLeft. A scroll inside an editor counts for that editor only.
  S.onSideScroll = (el, f) => {
    const mine = (e) => (e.target.closest?.(".ed-scroll") ?? el) === el;
    el.addEventListener(
      "wheel",
      (e) => {
        if (
          mine(e) &&
          (Math.abs(e.deltaX) > Math.abs(e.deltaY) || (e.shiftKey && e.deltaY))
        )
          f();
      },
      { passive: true },
    );
    let touch = null;
    el.addEventListener("touchstart", (e) => (touch = e.touches[0]), {
      passive: true,
    });
    el.addEventListener(
      "touchmove",
      (e) => {
        const t = e.touches[0];
        // A drag in an editor (S.hold) moves a note, not the view.
        if (
          touch &&
          !S.holding &&
          mine(e) &&
          Math.abs(t.clientX - touch.clientX) >
            Math.abs(t.clientY - touch.clientY)
        )
          f();
      },
      { passive: true },
    );
    // A press outside the client area is on a scrollbar.
    el.addEventListener("pointerdown", (e) => {
      if (
        e.target === el &&
        (e.offsetX > el.clientWidth || e.offsetY > el.clientHeight)
      )
        f();
    });
    el.addEventListener("keydown", (e) => {
      if (
        e.target === el &&
        ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
      )
        f();
    });
  };

  // Plays one sound for a click (the engine starts its audio on a click).
  S.audition = (sound, midi = 60) => {
    const E = S.engine();
    E.start();
    E.audition(sound, midi);
  };
})();
