// Writes onboarding/cards/poster.html, the card in the chat after
// "Welcome to Agency!": Agency's wordmark over the stage's waves,
// in Agency's colours (its design system: the warm dark, cream and the brand
// orange). Run: bun scripts/poster.ts
//
// `posterHtml` draws the same picture at any size: scripts/key-art.ts uses
// it for the agent's key art on Agency (16:9).

import { join } from "node:path";
import { POSTER_HEIGHT } from "../onboarding/parts/1-chat/part.ts";
import { LETTERS, LOGO_BOX } from "../onboarding/stage/finale/logo.js";

/** The poster at W × H px. `mark` is the wordmark's width, as a share of W. */
export function posterHtml(W: number, H: number, mark = 0.6): string {
  const u = H / 500; // the card's unit: everything is drawn for 500 px high

  // The waves, as the stage draws them: further back near the horizon, closer
  // and bigger towards the bottom, from red-orange to amber.
  const waves: string[] = [];
  const N = 16;
  const k = Math.max(1, Math.round(W / H));
  for (let i = 0; i < N; i++) {
    const f = i / (N - 1);
    const y = H * 0.6 + f ** 1.35 * H * 0.38;
    const amp = (4 + f * 16) * u;
    // a period that divides W, so the slide by W loops seamlessly
    const period = W / (k * (i % 3 === 0 ? 1 : 2));
    const phase = i * 1.7;
    let d = "";
    for (let x = -10 * u; x <= W * 2 + 10 * u; x += 6 * u) {
      const kx = (2 * Math.PI * x) / period;
      const yy =
        y +
        amp * Math.sin(kx + phase) +
        amp * 0.2 * Math.sin(kx * 2 + phase * 0.7);
      d += `${d ? "L" : "M"}${+x.toFixed(1)} ${yy.toFixed(1)}`;
    }
    const hue = Math.round(8 + f * 36);
    const light = Math.round(60 + f * 15);
    const alpha = (0.22 + 0.55 * (1 - Math.abs(f - 0.5) * 2)).toFixed(2);
    const dur = (26 - f * 12).toFixed(1);
    waves.push(
      `<path class="wv" d="${d}" stroke="hsl(${hue} 80% ${light}%)" stroke-opacity="${alpha}" style="animation-duration:${dur}s;animation-delay:-${(i * 1.3).toFixed(1)}s"/>`,
    );
  }

  // A few stars above them, the same every time, as dense as on the card.
  const stars: string[] = [];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const count = Math.round((46 * W) / H);
  for (let i = 0; i < count; i++) {
    const x = rnd() * W;
    const y = rnd() * H * 0.54;
    const r = (0.4 + rnd() * 0.9) * u;
    stars.push(
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" style="animation-delay:-${(rnd() * 5).toFixed(1)}s"/>`,
    );
  }

  // The wordmark: `mark` of the width, its middle at (W / 2, 0.456 H).
  const [bx = 0, by = 0, bw = 1, bh = 1] = LOGO_BOX.split(" ").map(Number);
  const s = bw / (W * mark); // logo units per px
  const box = [
    bx + bw / 2 - (W / 2) * s,
    by + bh / 2 - H * 0.456 * s,
    W * s,
    H * s,
  ]
    .map((v) => +v.toFixed(2))
    .join(" ");

  return `<!-- Card: Agency's wordmark over the stage's waves, in Agency's colours (its design system: the warm dark, cream, the brand orange). An inert Agency HTML snippet: no scripts, no network; CSS and inline SVG only, ${W} × ${H}. Made by scripts/poster.ts: edit that, not this. -->
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .poster {
    position: relative; width: 100%; max-width: ${W}px; height: ${H}px; overflow: hidden;
    background: radial-gradient(120% 90% at 50% 40%, #2a1d16 0%, #1c1a18 45%, #121110 100%);
  }
  /* in the middle, so a narrower card (a phone) crops both sides alike */
  svg { position: absolute; top: 0; left: 50%; margin-left: -${W / 2}px; width: ${W}px; height: ${H}px; }
  .glow { fill: url(#glow); }
  .stars circle { fill: #f4f1ea; opacity: .5; animation: twinkle 5s ease-in-out infinite alternate; }
  .wv { fill: none; stroke-width: ${+(1.2 * u).toFixed(2)}; animation: tide linear infinite; }
  .waves { mask: url(#fade); }
  .mark { color: #f4f1ea; animation: rise 1.4s cubic-bezier(.2,.8,.2,1) both; }
  .mark path { fill: currentColor; fill-rule: evenodd; }
  @keyframes tide { to { transform: translateX(-${W}px); } }
  @keyframes twinkle { to { opacity: .15; } }
  @keyframes rise { from { opacity: 0; transform: translateY(${+(8 * u).toFixed(1)}px); } }
  @media (prefers-reduced-motion: reduce) { .wv, .stars circle, .mark { animation: none; } }
</style>
<div class="poster">
<svg viewBox="0 0 ${W} ${H}" aria-hidden="true">
  <defs>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#e2482c" stop-opacity=".28"/><stop offset="1" stop-color="#e2482c" stop-opacity="0"/></radialGradient>
    <linearGradient id="fadeG" x1="0" y1="0" x2="0" y2="1"><stop offset=".52" stop-color="#fff" stop-opacity="0"/><stop offset=".66" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity=".6"/></linearGradient>
    <mask id="fade"><rect width="${W}" height="${H}" fill="url(#fadeG)"/></mask>
  </defs>
  <g class="stars">${stars.join("")}</g>
  <ellipse class="glow" cx="${W / 2}" cy="${H * 0.46}" rx="${W * 0.48}" ry="${H * 0.3}"/>
  <g class="waves">${waves.join("")}</g>
</svg>
<svg class="mark" viewBox="${box}" role="img" aria-label="Agency">
  ${LETTERS.map((d) => `<path d="${d}"/>`).join("")}
</svg>
</div>
`;
}

if (import.meta.main)
  await Bun.write(
    join(import.meta.dir, "..", "onboarding", "cards", "poster.html"),
    posterHtml(500, POSTER_HEIGHT),
  );
