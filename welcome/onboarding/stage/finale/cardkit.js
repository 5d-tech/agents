// The drawing kit for the wall's cards (cards/): fonts, a seeded
// random source, and helpers on one 2D context, in a frame 640 wide.
//
//   kit(g, w, h, seed)   K: K.R (random 0..1), K.w, K.h, rr, box, text,
//                        lines (greeked text), lin / rad (gradients), fill,
//                        circle, path, brand (an agent's mark, top left)

export const INTER = '"Inter Variable", Inter, system-ui, sans-serif';
export const SERIF = "Fraunces, Georgia, serif";
export const BEBAS = '"Bebas Neue", Impact, sans-serif';
export const MONO = 'ui-monospace, "SF Mono", Menlo, monospace';

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── Drawing helpers, on one context ──
export function kit(g, w, h, seed) {
  const R = rng(seed);
  const K = {
    R,
    w,
    h,
    rr(x, y, ww, hh, r) {
      g.beginPath();
      g.roundRect(x, y, ww, hh, r);
    },
    box(x, y, ww, hh, r, fill, stroke, lw = 1) {
      K.rr(x, y, ww, hh, r);
      if (fill) {
        g.fillStyle = fill;
        g.fill();
      }
      if (stroke) {
        g.strokeStyle = stroke;
        g.lineWidth = lw;
        g.stroke();
      }
    },
    text(str, x, y, font, color, align = "left", base = "alphabetic") {
      g.font = font;
      g.fillStyle = color;
      g.textAlign = align;
      g.textBaseline = base;
      g.fillText(str, x, y);
    },
    // Greeked lines of text: n lines from (x, y), up to width ww.
    lines(x, y, ww, n, gap, color, thick = 3, last = 0.6) {
      g.fillStyle = color;
      for (let i = 0; i < n; i++) {
        const lw =
          i === n - 1
            ? ww * (last * (0.6 + R() * 0.4))
            : ww * (0.82 + R() * 0.18);
        K.rr(x, y + i * gap, lw, thick, thick / 2);
        g.fill();
      }
    },
    lin(x0, y0, x1, y1, stops) {
      const gr = g.createLinearGradient(x0, y0, x1, y1);
      for (const [o, c] of stops) gr.addColorStop(o, c);
      return gr;
    },
    rad(cx, cy, r0, r1, stops) {
      const gr = g.createRadialGradient(cx, cy, r0, cx, cy, r1);
      for (const [o, c] of stops) gr.addColorStop(o, c);
      return gr;
    },
    fill(style) {
      g.fillStyle = style;
      g.fillRect(0, 0, w, h);
    },
    circle(x, y, r, fill, stroke, lw = 1) {
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      if (fill) {
        g.fillStyle = fill;
        g.fill();
      }
      if (stroke) {
        g.strokeStyle = stroke;
        g.lineWidth = lw;
        g.stroke();
      }
    },
    path(pts, stroke, lw = 2, close = false, fill = null) {
      g.beginPath();
      pts.forEach(([x, y], i) => {
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      });
      if (close) g.closePath();
      if (fill) {
        g.fillStyle = fill;
        g.fill();
      }
      if (stroke) {
        g.strokeStyle = stroke;
        g.lineWidth = lw;
        g.lineJoin = "round";
        g.lineCap = "round";
        g.stroke();
      }
    },
    // The agent's mark, top left: a dot and a name; a pill top right.
    brand(
      name,
      color,
      {
        dot = color,
        font = `600 11px ${INTER}`,
        pill,
        pillBg,
        pillFg = "#fff",
      } = {},
    ) {
      K.circle(26, 24, 5, dot);
      K.text(name, 38, 28, font, color);
      if (pill) {
        g.font = `600 9.5px ${INTER}`;
        const pw = g.measureText(pill).width + 18;
        K.box(w - 20 - pw, 15, pw, 18, 9, pillBg || color);
        K.text(
          pill,
          w - 20 - pw / 2,
          27.5,
          `600 9.5px ${INTER}`,
          pillFg,
          "center",
        );
      }
    },
  };
  return K;
}
