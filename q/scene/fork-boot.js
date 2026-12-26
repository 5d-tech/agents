// The live fork window's boot animation: the fork button's guilloché strands (fork-pulse.js) drawing and looping inside the frame area,
// with one quiet line naming the real phase. No DOM here besides the node it builds; the timing follows real events and is decided in
// fork-window.js with an injected clock, using the constants and `revealAt` below.
import { strandPaths } from "./fork-pulse.js";

export const PHASE_TEXT = {
  building: "Building your fork",
  starting: "Starting",
  loading: "Loading its page",
};
/** The boot stays at least this long, so a fast start does not flash. */
export const MIN_MS = 700;
/** One loop of the strands (CSS `--fw-cycle`): drawn in, held, faded out. */
export const CYCLE_MS = 1600;
/** Where in a loop every strand is fully drawn and none has started to fade: the last strand finishes at 36*27 + 200 = 1172 ms and the first starts fading at 1360 ms. */
export const SETTLE_MS = 1266;
/** The strands converge out and the page fades in over this long. */
export const FADE_MS = 240;
/** The card opens to its docked height over this long. */
export const OPEN_MS = 180;

/**
 * When to reveal the page, in ms from the boot's start: not before MIN_MS, and at the loop's next settled moment so the stroke in progress
 * finishes first. `readyAt` is when the page was fully there and its frame had loaded. Reduced motion has no strands to finish.
 */
export function revealAt(readyAt, reduced) {
  const t = Math.max(readyAt, MIN_MS);
  if (reduced) return t;
  return t + ((SETTLE_MS - (t % CYCLE_MS) + CYCLE_MS) % CYCLE_MS);
}

const FIG_X0 = 36,
  FIG_X1 = 364,
  FIG_A = 88; // the figure's extent in the 400x240 box: a margin of 36 left and right, 32 above and below

/** Builds the boot node: `{root, phase(text), reveal(), fail(text), destroy()}`. `reduced` leaves out the strands. */
export function createBootNode(doc, { reduced = false } = {}) {
  const el = (tag, cls) => {
    const n = doc.createElement(tag);
    n.className = cls;
    return n;
  };
  const root = el("div", "fw-boot"),
    line = el("p", "fw-phase");
  line.setAttribute("role", "status");
  if (!reduced && doc.createElementNS) {
    const ns = "http://www.w3.org/2000/svg",
      svg = doc.createElementNS(ns, "svg");
    svg.setAttribute("class", "fw-strands");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("viewBox", "0 0 400 240");
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    // One complete, symmetric form inside the box: the phases are evenly spaced over a full turn (so the set mirrors left to right: sin(3PI(1-t)+p) = sin(3PI t-p)), both ends taper to points
    // inside a margin, and each strand is drawn from the centre outwards as two halves so a half-drawn figure is still centred.
    const curve = (t, phase) => [
      FIG_X0 + t * (FIG_X1 - FIG_X0),
      120 + Math.sin(Math.PI * t) * FIG_A * Math.sin(t * Math.PI * 3 + phase),
    ];
    for (const half of [-1, 1]) {
      strandPaths(doc, ns, {
        normalize: true,
        steps: 80,
        point: (u, phase) => curve(0.5 + half * 0.5 * u, phase),
      }).forEach((p, i) => {
        p.setAttribute("class", "fw-strand");
        p.setAttribute("stroke-width", "1");
        p.style.setProperty("--i", String(i));
        svg.append(p);
      });
    }
    root.append(svg);
  }
  root.append(line);
  return {
    root,
    strands: () => root.querySelectorAll(".fw-strand"),
    phase(text) {
      if (line.textContent !== text) line.textContent = text;
    },
    /** The page is ready: the strands settle and fade (CSS), the line fades with them. */
    reveal() {
      root.dataset.state = "reveal";
    },
    /** The boot ended without a page: the strands fade and the reason stands in the line. */
    fail(text) {
      root.dataset.state = "fail";
      line.textContent = text;
      line.setAttribute("role", "alert");
    },
    destroy() {
      root.remove();
    },
  };
}
