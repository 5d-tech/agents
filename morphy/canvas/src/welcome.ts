// The welcome: the first screen, before morphy draws anything. Three parts
// are generated anew on every visit, in the orb's pink and blue:
//
// - a backdrop of soft ribbons drifting along a slowly changing flow;
// - a headline that morphs through things morphy can build;
// - three ideas, one app, one restyle and one task, picked at random from
//   the pool the server sends, each with a small picture drawn for it; "Give
//   me more ideas" deals three others, without a model turn.
//
// Everything stops once the welcome is replaced, and stays still for a
// person who asked for reduced motion.

import { escapeHtml } from "./components.ts";
import { native } from "./screen-scope.ts";

/** What the welcome shows: the idea pool, and the person's saved screens. */
export type Welcome = { suggestions: string[]; saved: string[] };

/** Kinds of idea. The pool lists an app, a restyle and a task, in turn. */
const KINDS = ["app", "look", "task"] as const;
type Kind = (typeof KINDS)[number];

const KIND_LABEL = {
  app: "An app",
  look: "A new look",
  task: "A task",
} satisfies Record<Kind, string>;

/** What the headline morphs through. */
const BUILDS = [
  "a workout tracker",
  "a budget",
  "a neon theme",
  "a research brief",
  "a trip plan",
  "a reading list",
  "a habit app",
  "a newspaper look",
  "a meal planner",
  "a dashboard",
];

const PINK = "#f06bb5";
const BLUE = "#1ab8f0";
/** How long each phrase stays before the next morphs in. */
const MORPH_EVERY_MS = 2_600;
/** Frames a morph takes, and their pace. */
const MORPH_FRAMES = 16;
const MORPH_FRAME_MS = 40;
/** The backdrop's frame rate: it is slow, and 30 is plenty. */
const DRIFT_FRAME_MS = 33;

function random(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function choose<T>(items: readonly T[]): T | undefined {
  return items[Math.floor(Math.random() * items.length)];
}

/** One idea of each kind, picked at random from the pool, other than the
 * ones in `shown` while there are others. */
function pick(
  pool: readonly string[],
  shown: ReadonlySet<string> = new Set(),
): { kind: Kind; text: string }[] {
  return KINDS.flatMap((kind, k) => {
    const options = pool.filter((_, index) => index % KINDS.length === k);
    const fresh = options.filter((text) => !shown.has(text));
    const text = choose(fresh.length > 0 ? fresh : options);
    return text ? [{ kind, text }] : [];
  });
}

/** The cards of some ideas. */
function ideaCards(ideas: { kind: Kind; text: string }[]): string {
  return ideas
    .map(
      ({ kind, text }) =>
        `<button class="card btn-card idea" data-say="${escapeHtml(text)}">${art(kind)}<span class="kicker">${KIND_LABEL[kind]}</span><strong>${escapeHtml(text)}</strong><span class="muted small">Try it →</span></button>`,
    )
    .join("");
}

/** A small picture for an idea, drawn anew each time. */
function art(kind: Kind): string {
  const open = '<svg class="idea-art" viewBox="0 0 120 64" aria-hidden="true">';
  if (kind === "app") {
    // A tiny app: bars of a chart, and a few ticked rows.
    const bars = Array.from({ length: 6 }, (_, i) => {
      const height = Math.round(random(8, 34));
      return `<rect class="idea-bar" style="animation-delay:${i * 70}ms" x="${8 + i * 9}" y="${44 - height}" width="6" height="${height}" rx="2" fill="${i % 2 ? BLUE : PINK}"/>`;
    }).join("");
    const rows = Array.from({ length: 3 }, (_, i) => {
      const done = Math.random() < 0.6;
      const y = 12 + i * 14;
      return `<rect x="70" y="${y}" width="8" height="8" rx="2" fill="${done ? BLUE : "none"}" stroke="${BLUE}" stroke-width="1.5"/><rect x="82" y="${y + 2}" width="${Math.round(random(18, 30))}" height="4" rx="2" fill="currentColor" opacity="0.25"/>`;
    }).join("");
    return `${open}<rect x="2" y="2" width="116" height="60" rx="9" fill="none" stroke="currentColor" stroke-opacity="0.15"/>${bars}<rect x="8" y="46" width="52" height="2" rx="1" fill="currentColor" opacity="0.2"/>${rows}</svg>`;
  }
  if (kind === "look") {
    // A palette built from a random hue.
    const hue = Math.floor(random(0, 360));
    const step = random(18, 48);
    const swatches = Array.from({ length: 5 }, (_, i) => {
      const color = `hsl(${(hue + i * step) % 360} ${Math.round(random(55, 85))}% ${Math.round(random(42, 70))}%)`;
      return `<circle class="idea-swatch" style="animation-delay:${i * 80}ms" cx="${16 + i * 22}" cy="32" r="${Math.round(random(9, 13))}" fill="${color}"/>`;
    }).join("");
    return `${open}${swatches}</svg>`;
  }
  // A task: a page of lines, and a magnifier over it.
  const lines = Array.from({ length: 5 }, (_, i) => {
    const width = Math.round(random(34, 70));
    return `<rect class="idea-line" style="animation-delay:${i * 90}ms" x="14" y="${12 + i * 9}" width="${width}" height="4" rx="2" fill="currentColor" opacity="0.25"/>`;
  }).join("");
  const x = Math.round(random(58, 84));
  const y = Math.round(random(22, 34));
  return `${open}<rect x="8" y="4" width="76" height="56" rx="6" fill="none" stroke="currentColor" stroke-opacity="0.15"/>${lines}<circle cx="${x}" cy="${y}" r="12" fill="${PINK}" fill-opacity="0.15" stroke="${PINK}" stroke-width="2.5"/><line x1="${x + 9}" y1="${y + 9}" x2="${x + 18}" y2="${y + 18}" stroke="${BLUE}" stroke-width="3.5" stroke-linecap="round"/></svg>`;
}

/** The welcome's markup. */
function welcomeHtml(welcome: Welcome): string {
  const ideas = pick(welcome.suggestions);
  const first = choose(BUILDS) ?? "an app";
  return `<div class="stack enter">
    <section class="hero welcome-hero">
      <canvas class="welcome-drift" aria-hidden="true"></canvas>
      <div class="welcome-content stack">
        <span class="pill" style="align-self:flex-start">morphy</span>
        <h1 class="welcome-title">Tell me what you need.<br>I'll build you <span class="morph">${escapeHtml(first)}</span>.</h1>
        <p class="lead">Apps you can use right away. Any look you want, for the whole canvas. Or hand me a task (research, a plan, a draft) and watch it come together on screen.</p>
      </div>
    </section>
    ${
      ideas.length > 0
        ? `<div class="grid-3 welcome-ideas">${ideaCards(ideas)}</div>
    <button class="btn more-ideas" type="button"><svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M2 4h3.5c2 0 3 1 4 3s2 3 4 3H14M11.5 8l2.5 2-2.5 2M2 12h3.5c1 0 1.7-.3 2.3-.8M10 4.8c.6-.5 1.3-.8 2.5-.8H14M11.5 2l2.5 2-2.5 2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>Give me more ideas</button>`
        : ""
    }
    ${
      welcome.saved.length > 0
        ? `<section class="stack"><span class="kicker">Your screens</span><div class="row">${welcome.saved
            .map(
              (title) =>
                `<button class="btn" data-say="${escapeHtml(`Open my saved screen "${title}"`)}">${escapeHtml(title)}</button>`,
            )
            .join("")}</div></section>`
        : ""
    }
  </div>`;
}

/** Shows the welcome on the stage and starts its moving parts. */
export function showWelcome(stage: HTMLElement, welcome: Welcome): void {
  stage.innerHTML = welcomeHtml(welcome);
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const drift = stage.querySelector("canvas.welcome-drift");
  if (drift instanceof HTMLCanvasElement) startDrift(drift, still);
  const morph = stage.querySelector(".welcome-title .morph");
  if (morph instanceof HTMLElement && !still) startMorph(morph);
  const ideas = stage.querySelector(".welcome-ideas");
  stage.querySelector(".more-ideas")?.addEventListener("click", () => {
    if (!(ideas instanceof HTMLElement)) return;
    const shown = new Set(
      [...ideas.querySelectorAll("[data-say]")].map(
        (card) => card.getAttribute("data-say") ?? "",
      ),
    );
    ideas.innerHTML = ideaCards(pick(welcome.suggestions, shown));
    // Deal them in again.
    ideas.classList.remove("dealt");
    void ideas.offsetWidth;
    ideas.classList.add("dealt");
  });
}

/** One ribbon of the backdrop: where it runs, how it waves, its color. */
type Ribbon = {
  y: number;
  amplitude: number;
  wave: number;
  speed: number;
  phase: number;
  width: number;
  color: string;
};

/** Ribbons drift across the hero along a slowly changing flow. */
function startDrift(canvas: HTMLCanvasElement, still: boolean): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const ribbons: Ribbon[] = Array.from({ length: 7 }, (_, i) => ({
    y: random(0.1, 0.95),
    amplitude: random(0.06, 0.22),
    wave: random(0.004, 0.011),
    speed: random(0.15, 0.4) * (i % 2 ? 1 : -1),
    phase: random(0, Math.PI * 2),
    width: random(30, 90),
    color: i % 3 === 0 ? BLUE : i % 3 === 1 ? PINK : "#9b8cf0",
  }));
  let last = 0;
  const draw = (now: number) => {
    if (!canvas.isConnected) return;
    if (!still) native.requestAnimationFrame(draw);
    if (now - last < DRIFT_FRAME_MS) return;
    last = now;
    const pixels = devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * pixels)) {
      canvas.width = Math.round(width * pixels);
      canvas.height = Math.round(height * pixels);
    }
    context.setTransform(pixels, 0, 0, pixels, 0, 0);
    context.clearRect(0, 0, width, height);
    context.filter = "blur(22px)";
    context.lineCap = "round";
    const time = now / 1000;
    for (const ribbon of ribbons) {
      context.beginPath();
      for (let x = -40; x <= width + 40; x += 16) {
        const y =
          ribbon.y * height +
          ribbon.amplitude *
            height *
            (Math.sin(x * ribbon.wave + time * ribbon.speed + ribbon.phase) +
              0.35 *
                Math.sin(x * ribbon.wave * 2.3 - time * ribbon.speed * 0.7));
        if (x === -40) context.moveTo(x, y);
        else context.lineTo(x, y);
      }
      context.strokeStyle = ribbon.color;
      context.globalAlpha = 0.28;
      context.lineWidth = ribbon.width;
      context.stroke();
    }
  };
  native.requestAnimationFrame(draw);
}

/** The headline's phrase scrambles into the next, every few seconds. */
function startMorph(element: HTMLElement): void {
  const letters = "abcdefghijklmnopqrstuvwxyz";
  let index = BUILDS.indexOf(element.textContent ?? "");
  const next = () => {
    if (!element.isConnected) return;
    index = (index + 1) % BUILDS.length;
    const target = BUILDS[index] ?? "";
    let frame = 0;
    const tick = () => {
      if (!element.isConnected) return;
      frame += 1;
      const settled = Math.floor((target.length * frame) / MORPH_FRAMES);
      element.textContent =
        target.slice(0, settled) +
        Array.from(target.slice(settled), (char) =>
          char === " " ? " " : (choose([...letters]) ?? char),
        ).join("");
      if (frame < MORPH_FRAMES) native.setTimeout(tick, MORPH_FRAME_MS);
      else {
        element.textContent = target;
        native.setTimeout(next, MORPH_EVERY_MS);
      }
    };
    tick();
  };
  native.setTimeout(next, MORPH_EVERY_MS);
}
