// The blob's words, always beside the blob. A line sits beside the blob and rides with it: each
// word comes out of the blob (last word first, so it reads as the blob
// talking) and follows it on a spring, the farther from the blob the
// looser, so a quick move pulls the line into a short tail. A tail can
// stretch but never bunches up.
//
// While the blob is shown, E.caption (the blob's voice) goes here instead
// of the bottom of the screen; another voice (E.captionVoice) and the chat
// keep the bottom caption.
//
//   Words.speak(text, { side, hold, y, strong, lead, ink })   "" clears
//     side    "left" | "right" of the blob (picked by where it is)
//     hold    ms before the line fades by itself
//     y       a fixed top for the line (room px), for a blob that bounces or
//             darts: the words still come out of it and follow it across
//     strong  a regex: words that match are lit (the "scene" in "called a
//             scene.")
//     lead    a small line above, that the line finishes ("an agent that").
//             On a phone such a line (the reel's) goes centred over the
//             blob, as there's no room beside it
//     phone   { x, y, w }: a place of its own for such a line on a phone,
//             where over the blob it would cover the scene: its middle, its
//             top and its width (room px); what's left out goes by the blob
//     ink     dark words, for a bright scene (paper, a poster)
//     cls     a class for the line (a scene setting it in its own face)
//   Words.opts      defaults for the lines E.caption sends (a push sets y)
//   Words.strong    a regex lit in the lines E.caption sends, or null
//   Words.reset()
//   Words.current() the line showing now, as { text, opts, left } (ms before
//                   it fades), or null: so an aside can put it back
(() => {
  const room = document.getElementById("room");
  const cap = document.getElementById("caption");
  const host = document.createElement("div");
  host.className = "mwords";
  room.append(host);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const W = () => room.clientWidth,
    H = () => room.clientHeight;
  // A long line wraps: two or three rows, more on a phone.
  const MAXW = () => Math.min(580, W() - 40);

  let line = null;
  function fadeOut(L) {
    clearTimeout(L.timer);
    L.el.classList.add("out");
    setTimeout(() => L.el.remove(), 450);
  }
  function speak(
    text,
    { side, hold = 2600, y, strong, lead, ink, cls, phone } = {},
  ) {
    // The same lead as the line before (the flurry's "or one that…") stays
    // where it is, rather than fading out and coming in again.
    const kept =
      text && lead && line?.lead === lead && line.words[0]
        ? { ...line.words[0] }
        : null;
    if (kept) line.words[0].el.style.visibility = "hidden";
    if (line) fadeOut(line);
    line = null;
    if (!text) return;
    const el = document.createElement("div");
    const over = lead && E.layout.phone ? { ...phone } : null;
    el.className =
      (ink ? "mline ink" : "mline") +
      (over ? " over" : "") +
      (cls ? ` ${cls}` : "");
    el.style.maxWidth = `${over?.w ?? MAXW()}px`;
    const parts = String(text).split(" ");
    el.innerHTML =
      (lead ? `<span class="lead">${E.esc(lead)}</span>` : "") +
      parts
        .map(
          (w) =>
            `<span${strong?.test(w) ? ' class="strong"' : ""}>${E.esc(w)}</span>`,
        )
        .join(" ");
    host.append(el);
    const spans = [...el.children];
    const offs = spans.map((sp) => [sp.offsetLeft, sp.offsetTop]);
    const lw = el.offsetWidth,
      lh = el.offsetHeight;
    el.classList.add("free");
    const sx = Pr.sx ?? W() / 2,
      sy = Pr.sy ?? H() / 2;
    side = side || (sx > W() * 0.62 ? "left" : "right");
    const n = spans.length;
    const L = {
      el,
      side,
      lw,
      lh,
      y,
      over,
      lead,
      text,
      opts: { side, y, strong, lead, ink, cls, phone },
      hold,
      t0: performance.now(),
      words: spans.map((sp, i) => ({
        el: sp,
        ox: offs[i][0],
        oy: offs[i][1],
        x: sx - 10,
        y: sy - 16,
        vx: 0,
        vy: 0,
        // the lead is there at once; then the words in reading order (top
        // row first, left to right)
        at: lead ? (i ? (i - 1) * 55 + 60 : 0) : i * 55,
        placed: false,
        // how far it is from the blob, in reading order
        lag: side === "right" ? i : n - 1 - i,
        i,
      })),
    };
    if (kept) {
      // already in: where it was, at full size, from the first frame
      const w = L.words[0];
      Object.assign(w, { x: kept.x, y: kept.y, vx: kept.vx, vy: kept.vy });
      w.at = -1000;
      w.placed = true;
      w.el.style.opacity = "1";
      w.el.style.transform = `translate3d(${w.x.toFixed(1)}px, ${w.y.toFixed(1)}px, 0)`;
    }
    L.timer = setTimeout(
      () => line === L && speak(""),
      hold / (window.PACE || 1),
    );
    line = L;
    Pr.pulse = 0.1;
  }

  let last = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(1 / 30, (now - last) / 1000);
    last = now;
    if (!line) return;
    const L = line,
      r = Pr.sr || 30,
      gap = 12;
    let ax =
      L.side === "right"
        ? Pr.sx + r * 0.85 + gap
        : Pr.sx - r * 0.85 - gap - L.lw;
    let ay = L.y ?? Pr.sy - r * 0.85 - L.lh * 0.55;
    const beside = ax;
    if (L.over) {
      ax = (L.over.x ?? Pr.sx) - L.lw / 2;
      ay = L.over.y ?? Pr.sy - r - 20 - L.lh;
    }
    ax = clamp(ax, 20, W() - L.lw - 20);
    // No room beside the blob (a long line at the edge, or on a phone): the
    // line rises over it, as far as it would cover it. (Not the reel's
    // lines, which have a lead: its scenes are laid out round them.)
    if (L.y == null && !L.lead) {
      const over = clamp(Math.abs(ax - beside) / (r + gap), 0, 1);
      ay = Math.min(ay, ay + (Pr.sy - r - gap - L.lh - ay) * over);
    }
    // (on a phone, under the corner's mute)
    ay = clamp(ay, E.layout.phone ? 48 : 20, H() - L.lh - 20);
    const el = (now - L.t0) * (window.PACE || 1);
    for (const w of L.words) {
      if (el < w.at) continue;
      // it comes in at its place in the line, from just above it
      if (!w.placed) {
        w.placed = true;
        w.x = ax + w.ox;
        w.y = ay + w.oy - 14;
        w.vx = 0;
        w.vy = 0;
      }
      const stiff = 190 / (1 + w.lag * 0.3),
        damp = 2 * Math.sqrt(stiff) * 0.72;
      w.vx += ((ax + w.ox - w.x) * stiff - w.vx * damp) * dt;
      w.vy += ((ay + w.oy - w.y) * stiff - w.vy * damp) * dt;
      w.x += w.vx * dt;
      w.y += w.vy * dt;
    }
    for (const w of L.words) {
      // never into the word before it on the same row
      const prev = L.words[w.i - 1];
      if (prev && prev.oy === w.oy && el >= Math.max(w.at, prev.at)) {
        const min = prev.x + (w.ox - prev.ox) * 0.98;
        if (w.x < min) {
          w.x = min;
          w.vx = Math.max(w.vx, prev.vx);
        }
      }
      const age = el - w.at;
      if (age < 0) continue;
      // nor up into the row above it, on a quick drop
      const up = L.words.findLast(
        (o) => o.oy < w.oy && o.ox <= w.ox && el >= o.at,
      );
      if (up) {
        const min = up.y + (w.oy - up.oy) * 0.85;
        if (w.y < min) {
          w.y = min;
          w.vy = Math.max(w.vy, up.vy);
        }
      }
      const a = Math.min(1, age / 240);
      const sc = 0.94 + 0.06 * (1 - (1 - a) ** 3);
      w.el.style.opacity = a.toFixed(3);
      w.el.style.transform = `translate3d(${w.x.toFixed(1)}px, ${w.y.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`;
    }
  }
  requestAnimationFrame(frame);

  // The blob's captions come here while it's on screen.
  const plain = E.caption;
  E.caption = async (text, hold = 0) => {
    if (E.captionVoice || !Pr.shown) return plain(text, hold);
    cap.replaceChildren();
    const read = 1100 + String(text).length * 48 + hold;
    speak(text, {
      ...Words.opts,
      strong: Words.strong ?? undefined,
      hold: read + 900,
    });
    await E.sleep(read + (E.captionGap || 0));
  };

  window.Words = {
    speak,
    opts: {},
    strong: null,
    current() {
      if (!line) return null;
      const left =
        line.hold / (window.PACE || 1) - (performance.now() - line.t0);
      return left > 0 ? { text: line.text, opts: line.opts, left } : null;
    },
    reset() {
      speak("");
      host.replaceChildren();
      Words.opts = {};
      Words.strong = null;
    },
  };
})();
