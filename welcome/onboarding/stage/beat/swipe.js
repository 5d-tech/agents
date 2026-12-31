// The beatmaker's pads on a phone: one grid that's swiped both ways, its pads
// big enough for a thumb. The instruments' names stay on the left and the
// beats' numbers on top. It doesn't follow the beat as it plays.
// Only in the phone layout (engine/stage/kit/layout.js): in the wide one none
// of this is made, and beat.js lays the grid out as it always has.
//
// That there's more to see is told by a pad (and a row) cut by the edge,
// which fades; the whole beat, small, above, with a frame round the part in
// view, to tap or drag; and the grid sliding a little and back under a hand,
// again when they've left it alone, until they've been that way themselves (a
// few times at most). There's no arrow: it looks like a button, and says
// "press here" where it's a swipe.
//
//   BeatSwipe.on                 the phone's grid is up
//   BeatSwipe.mount(root, hand)  on a phone; hand: the hand's drawing (SVG)
//   BeatSwipe.unmount()
//   BeatSwipe.keep(build)        builds the grid again where it was
//   BeatSwipe.fit(room)          sizes the pads, in this much height (px)
//   BeatSwipe.paint(rows, step)  the small beat: [{ color, on: [bool] }]
//   BeatSwipe.more()             rows were added: the way down is shown again
//   BeatSwipe.reveal(r)          goes to row r, once it's all built
//   BeatSwipe.hint()             the first slide; ms it takes, or 0
//   BeatSwipe.target()           a pad in view, for the robot to land on
//   BeatSwipe.placed             the 3D keys go by the view: while it's up,
//                                and as it leaves, from where it was
//   BeatSwipe.view               for the 3D keys (console.js): how far it's
//                                scrolled, the part in view (px in .in) and
//                                how far its right and bottom edges fade
(() => {
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const NAMES = 54; // px, the names' column
  const GAP = 6; // between pads, and rows
  const BEAT = 14; // between beats
  const MOST = 56; // px, a pad at its biggest
  const FADE = 40; // px, at an edge with more past it
  const HINT_MS = 1900;
  const AGAIN_MS = 4000; // left alone this long, it's shown again
  const TIMES = 3; // at most, each way

  let root = null,
    inEl = null,
    wrap = null,
    ov = null,
    marks = null,
    hand = null,
    drawing = "";
  let been = { x: false, y: false },
    shown = { x: 0, y: 0 },
    ready = false, // they know how to press a pad
    idle = 0,
    ending = 0,
    self = 0, // till when a scroll is ours, not theirs (ms)
    raf = 0,
    last = null;
  const view = { x: 0, y: 0, box: [0, 0, 0, 0], fade: [0, 0] };

  const pads = () => wrap.clientWidth - NAMES - GAP;
  const leftOver = () => [
    wrap.scrollWidth - wrap.clientWidth - wrap.scrollLeft,
    wrap.scrollHeight - wrap.clientHeight - wrap.scrollTop,
  ];

  /** What follows the scroll: the numbers, the frame, the edges. */
  function follow() {
    if (!wrap) return;
    const x = wrap.scrollLeft,
      y = wrap.scrollTop;
    if (performance.now() > self) {
      if (x > 30) been.x = true;
      if (y > 20) been.y = true;
      if (idle) rest();
    }
    const [moreX, moreY] = leftOver();
    view.x = x;
    view.y = y;
    // (an edge's fade goes as the end comes into view)
    view.fade = [
      Math.max(0, Math.min(FADE, moreX)),
      Math.max(0, Math.min(FADE, moreY)),
    ];
    wrap.style.setProperty("--sx", `${x}px`);
    wrap.style.setProperty("--sy", `${y}px`);
    wrap.style.setProperty("--fx", `${view.fade[0]}px`);
    wrap.style.setProperty("--fy", `${view.fade[1]}px`);
    marks.firstChild.style.transform = `translateX(${-x}px)`;
    const w = wrap.scrollWidth - NAMES - GAP,
      h = wrap.scrollHeight;
    const f = ov.lastChild.style;
    f.left = `${(x / w) * 100}%`;
    f.width = `${Math.min(1, pads() / w) * 100}%`;
    f.top = `${(y / h) * 100}%`;
    f.height = `${Math.min(1, wrap.clientHeight / h) * 100}%`;
  }

  /** The small beat, drawn: a row of 16 for each instrument. */
  function draw() {
    if (!last || !ov) return;
    const { rows, step } = last;
    const cv = ov.firstChild;
    const pitch = Math.min(7, 56 / rows.length);
    const w = ov.clientWidth - 12,
      h = Math.round(pitch * rows.length);
    const dpr = devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      cv.style.height = `${h}px`;
    }
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const c = w / 16;
    rows.forEach((r, i) => {
      for (let s = 0; s < 16; s++) {
        g.fillStyle = r.on[s]
          ? r.color
          : s === step
            ? "rgba(255,255,255,0.75)"
            : "rgba(255,255,255,0.2)";
        g.fillRect(s * c + 1, i * pitch + 1, c - 2, pitch - 2);
        if (r.on[s] && s === step) {
          g.fillStyle = "rgba(255,255,255,0.55)";
          g.fillRect(s * c + 1, i * pitch + 1, c - 2, pitch - 2);
        }
      }
    });
  }

  const stopHint = () => {
    cancelAnimationFrame(raf);
    clearTimeout(ending);
    raf = 0;
    hand?.remove();
    hand = null;
  };

  /** The pads slide a little and back, a hand with them: along the beat
   * ("x") or down the instruments ("y"). Returns the ms it takes. */
  function slide(way) {
    const across = way === "x";
    const left = leftOver()[across ? 0 : 1];
    if (left < 20) return 0;
    stopHint();
    shown[way]++;
    const [x0, y0, x1, y1] = view.box;
    hand = document.createElement("div");
    hand.className = "swipe-hand";
    hand.innerHTML = drawing;
    hand.style.left = `${(x0 + x1) / 2 + (across ? 40 : -10)}px`;
    hand.style.top = `${across ? y0 + 14 : y0 + (y1 - y0) * 0.6}px`;
    inEl.append(hand);
    rest(HINT_MS + AGAIN_MS);
    if (calm.matches) {
      ending = setTimeout(stopHint, HINT_MS);
      return HINT_MS;
    }
    const prop = across ? "scrollLeft" : "scrollTop";
    const from = wrap[prop];
    const far = Math.min(110, left);
    const t0 = performance.now();
    self = t0 + HINT_MS + 200;
    const go = (t) => {
      if (!wrap || !hand) return;
      const k = Math.max(0, Math.min(1, (t - t0) / HINT_MS));
      const s =
        Math.sin(Math.max(0, Math.min(1, (k - 0.12) / 0.76)) * Math.PI) ** 2;
      wrap[prop] = from + far * s;
      hand.style.opacity = Math.min(1, k * 9, (1 - k) * 9);
      hand.style.transform = `translate${across ? "X" : "Y"}(${-far * s}px)`;
      if (k < 1) raf = requestAnimationFrame(go);
      else stopHint();
    };
    raf = requestAnimationFrame(go);
    return HINT_MS;
  }

  /** Left alone for a while, the way they haven't been is shown again. */
  function rest(ms = AGAIN_MS) {
    clearTimeout(idle);
    idle = setTimeout(() => {
      if (!wrap) return;
      const busy = root.querySelector(
        ".picker.on, .maker.finale, .grid-wrap.scan, .amp-btn:disabled",
      );
      const way = ["x", "y"].find(
        (w, i) => !been[w] && shown[w] < TIMES && leftOver()[i] >= 20,
      );
      const knows = ready || wrap.querySelectorAll(".row").length > 1;
      if (busy || !knows || !way || !slide(way)) rest();
    }, ms);
  }

  /** A touch, anywhere: the slide stops where it is, and what moves the pads
   * from here on is them (but for the slide's own last step). */
  const touched = () => {
    if (hand) {
      stopHint();
      self = performance.now() + 60;
    }
    rest();
  };

  const goTo = (e) => {
    const r = ov.getBoundingClientRect();
    const u = (e.clientX - r.left) / r.width,
      v = (e.clientY - r.top) / r.height;
    wrap.scrollLeft = u * (wrap.scrollWidth - NAMES - GAP) - pads() / 2;
    wrap.scrollTop = v * wrap.scrollHeight - wrap.clientHeight / 2;
  };

  const API = {
    on: false,
    placed: false,
    view,
    mount(r, hands) {
      // The layout it was made for stays, for as long as it's up.
      window.E.layout.keep("beat");
      API.placed = false;
      if (!window.E.layout.phone) return;
      root = r;
      inEl = root.querySelector(".maker > .in");
      wrap = root.querySelector(".grid-wrap");
      root.classList.add("swipes");
      ov = document.createElement("div");
      ov.className = "swipe-all";
      ov.setAttribute("aria-hidden", "true");
      ov.innerHTML = "<canvas></canvas><i></i>";
      marks = document.createElement("div");
      marks.className = "swipe-marks";
      marks.setAttribute("aria-hidden", "true");
      marks.innerHTML = "<div><b>1</b><b>2</b><b>3</b><b>4</b></div>";
      wrap.before(ov, marks);
      drawing = hands;
      been = { x: false, y: false };
      shown = { x: 0, y: 0 };
      ready = false;
      self = 0;
      last = null;
      wrap.addEventListener("scroll", follow, { passive: true });
      root.addEventListener("pointerdown", touched, {
        passive: true,
        capture: true,
      });
      ov.addEventListener("pointerdown", (e) => {
        self = 0;
        ov.setPointerCapture(e.pointerId);
        goTo(e);
      });
      ov.addEventListener("pointermove", (e) => {
        if (ov.hasPointerCapture(e.pointerId)) goTo(e);
      });
      API.on = API.placed = true;
      rest();
    },
    unmount() {
      window.E.layout.free("beat");
      if (!API.on) return;
      stopHint();
      clearTimeout(idle);
      idle = 0;
      root.removeEventListener("pointerdown", touched, { capture: true });
      root = inEl = wrap = ov = marks = last = null;
      API.on = false;
    },
    keep(build) {
      const x = wrap.scrollLeft,
        y = wrap.scrollTop;
      build();
      wrap.scrollLeft = x;
      wrap.scrollTop = y;
      follow();
    },
    fit(room) {
      const rows = wrap.querySelectorAll(".row").length;
      if (!rows) return;
      // Five and a half pads across: the last is cut by the edge.
      const pad = Math.min(
        MOST,
        Math.floor((pads() - 4 * GAP - BEAT) / 0.55) / 10,
      );
      inEl.style.setProperty("--pad", `${pad}px`);
      // The rows that fit; when not all do, the last is cut in half.
      const row = pad + GAP;
      const fits = (room + GAP) / row;
      wrap.style.maxHeight =
        fits >= rows
          ? ""
          : `${(Math.max(1, Math.floor(fits - 0.5)) + 0.5) * row}px`;
      const x = wrap.offsetLeft,
        y = wrap.offsetTop,
        w = wrap.clientWidth,
        h = wrap.clientHeight;
      view.box = [x + NAMES + GAP, y, x + w, y + h];
      draw();
      follow();
    },
    paint(rows, step) {
      last = { rows, step };
      draw();
    },
    more() {
      stopHint();
      been.y = false;
      shown.y = 0;
      ready = true;
      follow();
      rest();
    },
    reveal(r) {
      const row = wrap.querySelectorAll(".row")[r];
      if (!row) return;
      const over = row.offsetTop + row.offsetHeight - wrap.clientHeight;
      if (over <= wrap.scrollTop) return;
      self = performance.now() + 900;
      wrap.scrollTo({
        top: over,
        behavior: calm.matches ? "auto" : "smooth",
      });
    },
    hint() {
      ready = true;
      return been.x ? 0 : slide("x");
    },
    target() {
      const v = wrap.getBoundingClientRect();
      const x = v.left + NAMES + GAP + pads() / 2,
        y = v.top + v.height / 2;
      let best = null,
        near = Number.POSITIVE_INFINITY;
      for (const c of wrap.querySelectorAll(".cell")) {
        const r = c.getBoundingClientRect();
        const d =
          Math.abs(r.left + r.width / 2 - x) +
          Math.abs(r.top + r.height / 2 - y) * 1.01;
        if (d < near) {
          near = d;
          best = c;
        }
      }
      return best;
    },
  };
  window.BeatSwipe = API;
})();
