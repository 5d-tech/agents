import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import lore from "./assets/lore_shelf.png";
import repercussion from "./assets/repercussion_shelf.png";
import study from "./assets/study.png";
import {
  BOOKS,
  BOOKS_PER_ROW,
  SCENE_H,
  SCENE_W,
  SHELF_SPOT,
  SHELF_TITLES,
  type ShelfName,
  type SwapPhase,
} from "./layout";
import { ART } from "./layout.generated";
import "./StudyScene.css";

const SHELVES = {
  repercussion: { src: repercussion, size: ART.repercussion.size },
  lore: { src: lore, size: ART.lore.size },
} satisfies Record<ShelfName, { src: string; size: readonly number[] }>;

// Swap timeline, ms from the start.
const T = {
  open: 520,
  drop: 760,
  thud: 1380,
  rise: 1560,
  close: 2260,
  settled: 2620,
};

// The hatch in the floor under the shelf: a band from its back edge to the lip.
const PIT_BACK = SHELF_SPOT.floorY - 10;
const PIT_LIP = SHELF_SPOT.floorY + 11;
const PIT_INSET = 22;

// Red beacon on the shelf's top-left post, relative to the shelf's top-left.
const BEACON = { x: 19, y: 58 };

// Book highlights.
const GOLD = ["#ffe39a", "#d99a2b"];
const GAP = "#140907"; // the shelf back, showing under a lifted book
const TUG_MS = 220;

/** Top-left of a shelf standing on its spot. */
function shelfOrigin(name: ShelfName, shelfX: number) {
  const [w, h] = SHELVES[name].size;
  return { x: Math.round(shelfX - w / 2), y: SHELF_SPOT.floorY - h };
}

// Lamps in the background art, for the flicker.
const LAMPS = [
  { x: 57, y: 92, r: 14 },
  { x: 810, y: 12, r: 12 },
];

interface Dust {
  x: number;
  y: number;
  vx: number;
  vy: number;
  born: number;
  life: number;
  color: string;
}

const DUST = ["#c9b48f", "#a38b6a", "#8f7b62", "#e3d2ad"];

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const easeIn = (t: number) => t * t;
const easeOutBack = (t: number) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

function loadImage(src: string) {
  const img = new Image();
  img.src = src;
  return img;
}

/** Filled pixel ellipse, row by row, so it stays on the grid. */
function ellipse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
) {
  for (let dy = -ry; dy <= ry; dy++) {
    const half = Math.round(rx * Math.sqrt(1 - (dy / (ry + 0.5)) ** 2));
    ctx.fillRect(Math.round(cx - half), Math.round(cy + dy), half * 2, 1);
  }
}

/**
 * The Scholar's study: the background art, a lamp flicker, and the
 * bookshelf. Changing `shelf` runs the trapdoor swap: the shelf rumbles, the
 * hatch opens, it sinks out of sight, and the other one rises in its place.
 *
 * The books are buttons: hovering or focusing one lifts it with a gold edge,
 * and the selected book (`selectedBook`, an index into the shelf, row by row)
 * stands pulled out and twinkling. Arrow keys move between books.
 *
 * Children are laid over the scene in scene pixels (multiply by `scale`).
 */
export function StudyScene({
  shelf,
  scale,
  onSwap,
  selectedBook = null,
  instant = false,
  titles,
  onBookClick,
  shelfX = SHELF_SPOT.x,
  children,
}: {
  shelf: ShelfName;
  scale: number;
  onSwap?: (phase: SwapPhase, to: ShelfName) => void;
  selectedBook?: number | null;
  /** A change of `shelf` cuts straight to the new shelf, with no swap. */
  instant?: boolean;
  /** Books that hold writing, by shelf and index, with their titles. Their labels glow. */
  titles?: Partial<Record<ShelfName, Record<number, string>>>;
  /** `rect` is the book's place on screen, for an animation that starts there. */
  onBookClick?: (index: number, rect: DOMRect) => void;
  /** Where the shelf stands, its centre in scene pixels. Defaults to `SHELF_SPOT.x`. */
  shelfX?: number;
  children?: ReactNode;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shaker = useRef<HTMLDivElement>(null);
  const want = useRef(shelf);
  const report = useRef(onSwap);
  const cut = useRef(instant);
  const hovered = useRef<number | null>(null);
  const selected = useRef({ index: selectedBook, since: 0 });
  const [swapping, setSwapping] = useState(false);
  useEffect(() => {
    want.current = shelf;
    report.current = onSwap;
    cut.current = instant;
    if (selected.current.index !== selectedBook)
      selected.current = { index: selectedBook, since: performance.now() };
  });

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    const images = {
      study: loadImage(study),
      repercussion: loadImage(SHELVES.repercussion.src),
      lore: loadImage(SHELVES.lore.src),
    };

    let shown: ShelfName = want.current;
    let swap: {
      from: ShelfName;
      to: ShelfName;
      start: number;
      fired: Set<SwapPhase>;
    } | null = null;
    let dust: Dust[] = [];
    let shake = { until: 0, power: 0 };

    const puff = (
      now: number,
      x0: number,
      x1: number,
      y: number,
      n: number,
      up: number,
    ) => {
      for (let i = 0; i < n; i++)
        dust.push({
          x: x0 + Math.random() * (x1 - x0),
          y: y + Math.random() * 3,
          vx: (Math.random() - 0.5) * 40,
          vy: -up * (0.4 + Math.random() * 0.8),
          born: now,
          life: 500 + Math.random() * 700,
          color: DUST[Math.floor(Math.random() * DUST.length)],
        });
    };

    const drawShelf = (
      name: ShelfName,
      dx: number,
      dy: number,
      clip: boolean,
    ) => {
      const img = images[name];
      if (!img.complete) return;
      const [w, h] = SHELVES[name].size;
      const x = Math.round(shelfX - w / 2 + dx);
      const y = Math.round(SHELF_SPOT.floorY - h + dy);
      if (clip) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, SCENE_W, PIT_LIP);
        ctx.clip();
      }
      ctx.drawImage(img, x, y);
      if (clip) ctx.restore();
      return { x, y };
    };

    const drawHatch = (open: number) => {
      const [w] = SHELVES[shown].size;
      const x0 = Math.round(shelfX - w / 2 + PIT_INSET);
      const x1 = Math.round(shelfX + w / 2 - PIT_INSET);
      const mid = (x0 + x1) / 2;
      const half = (x1 - x0) / 2;
      // The pit.
      ctx.fillStyle = "#0a0605";
      ctx.fillRect(x0, PIT_BACK, x1 - x0, PIT_LIP - PIT_BACK);
      ctx.fillStyle = "#2a1c16";
      ctx.fillRect(x0, PIT_BACK, x1 - x0, 1);
      // Two iron plates that slide apart under the floor.
      const gap = Math.round(open * half);
      ctx.fillStyle = "#3b3436";
      ctx.fillRect(
        x0,
        PIT_BACK + 1,
        Math.round(half - gap),
        PIT_LIP - PIT_BACK - 1,
      );
      ctx.fillRect(
        Math.round(mid + gap),
        PIT_BACK + 1,
        Math.round(half - gap),
        PIT_LIP - PIT_BACK - 1,
      );
      ctx.fillStyle = "#5d5354";
      ctx.fillRect(x0, PIT_BACK + 1, Math.round(half - gap), 1);
      ctx.fillRect(
        Math.round(mid + gap),
        PIT_BACK + 1,
        Math.round(half - gap),
        1,
      );
      ctx.fillStyle = "#b8873e";
      for (let rx = x0 + 4; rx < x1 - 2; rx += 14) {
        const onPlate = rx < mid - gap - 1 || rx > mid + gap + 1;
        if (onPlate) ctx.fillRect(rx, PIT_LIP - 4, 1, 1);
      }
      // Stone lip in front.
      ctx.fillStyle = "#6e5a46";
      ctx.fillRect(x0 - 1, PIT_LIP, x1 - x0 + 2, 1);
      ctx.fillStyle = "#2b2019";
      ctx.fillRect(x0 - 1, PIT_LIP + 1, x1 - x0 + 2, 1);
      return { x0, x1 };
    };

    /** A book redrawn lifted (and grown, when pulled out), with a gold edge. */
    const drawBook = (
      index: number,
      at: { x: number; y: number },
      lift: number,
      grow: number,
      edge: string,
    ) => {
      const [bx, by, bw, bh] = BOOKS[shown][index];
      const x = at.x + bx;
      const y = at.y + by;
      ctx.fillStyle = GAP;
      ctx.fillRect(x, y + bh - lift, bw, lift);
      const dx = x - grow;
      const dy = y - lift - grow;
      const dw = bw + grow * 2;
      const dh = bh + grow * 2;
      ctx.drawImage(images[shown], bx, by, bw, bh, dx, dy, dw, dh);
      ctx.fillStyle = edge;
      ctx.fillRect(dx - 1, dy - 1, dw + 2, 1);
      ctx.fillRect(dx - 1, dy + dh, dw + 2, 1);
      ctx.fillRect(dx - 1, dy, 1, dh);
      ctx.fillRect(dx + dw, dy, 1, dh);
      return { x: dx, y: dy, w: dw, h: dh };
    };

    const drawBooks = (now: number, at: { x: number; y: number }) => {
      const h = hovered.current;
      const sel = selected.current;
      if (h !== null && h !== sel.index)
        drawBook(h, at, 2, 0, "rgba(255, 214, 120, 0.75)");
      if (sel.index === null) return;
      // A tug when picked: up 6, then settling to stand 3 proud of the shelf.
      const t = clamp((now - sel.since) / TUG_MS);
      const lift = Math.round(6 - 3 * t);
      const r = drawBook(
        sel.index,
        at,
        lift,
        1,
        GOLD[Math.floor(now / 260) % 2],
      );
      // Two sparks circle the book.
      ctx.fillStyle = "#fff6dc";
      for (const k of [0, Math.PI]) {
        const a = now / 420 + k;
        ctx.fillRect(
          Math.round(r.x + r.w / 2 + Math.cos(a) * (r.w / 2 + 3)),
          Math.round(r.y + r.h / 2 + Math.sin(a) * (r.h / 2 + 3)),
          1,
          1,
        );
      }
    };

    let id = requestAnimationFrame(function tick(now) {
      if (!swap && want.current !== shown && cut.current) shown = want.current;
      if (!swap && want.current !== shown) {
        swap = { from: shown, to: want.current, start: now, fired: new Set() };
      }

      ctx.clearRect(0, 0, SCENE_W, SCENE_H);
      if (images.study.complete) ctx.drawImage(images.study, 0, 0);

      // Lamp flicker: a dithered halo that breathes by a pixel or two.
      const f = Math.floor(now / 120) % 5;
      ctx.fillStyle = "rgba(255, 190, 90, 0.10)";
      for (const l of LAMPS)
        ellipse(
          ctx,
          l.x,
          l.y,
          l.r + [0, 1, 2, 1, 0][f],
          l.r + [0, 1, 2, 1, 0][f],
        );

      let open = 0;
      let shelfDx = 0;
      let shelfDy = 0;
      let clip = false;
      let beacon = false;

      if (swap) {
        const t = now - swap.start;
        const fire = (p: SwapPhase) => {
          if (swap!.fired.has(p)) return false;
          swap!.fired.add(p);
          if (p === "rumble") setSwapping(true);
          if (p === "settled") setSwapping(false);
          report.current?.(p, swap!.to);
          return true;
        };
        fire("rumble");
        const [w, h] = SHELVES[shown].size;
        const left = shelfX - w / 2 + PIT_INSET;
        const right = shelfX + w / 2 - PIT_INSET;

        if (t < T.drop) {
          shelfDx = Math.floor(now / 45) % 2 ? 1 : -1;
          beacon = true;
          if (Math.random() < 0.3)
            puff(now, left, right, SHELF_SPOT.floorY - 2, 1, 10);
        }
        if (t >= T.open) {
          fire("open");
          open = clamp((t - T.open) / 220);
        }
        if (t >= T.drop && t < T.rise) {
          fire("drop");
          clip = true;
          shelfDy = easeIn(clamp((t - T.drop) / (T.thud - T.drop))) * (h + 12);
          if (t >= T.thud && fire("thud")) {
            shake = { until: now + 320, power: 3 };
            puff(now, left, right, PIT_BACK, 40, 70);
          }
        }
        if (t >= T.rise) {
          if (fire("rise")) shown = swap.to;
          clip = true;
          const p = clamp((t - T.rise) / (T.close - T.rise));
          shelfDy = (1 - easeOutBack(p)) * (SHELVES[shown].size[1] + 12);
          open = 1;
        }
        if (t >= T.close) {
          if (fire("close")) {
            shake = { until: now + 160, power: 1 };
            puff(now, left, right, SHELF_SPOT.floorY + 2, 16, 30);
          }
          open = 1 - clamp((t - T.close) / 200);
          beacon = Math.floor(now / 120) % 2 === 0;
        }
        if (t >= T.settled) {
          fire("settled");
          swap = null;
          open = 0;
        }
      }

      // The hatch is drawn before the shelf, so a standing shelf covers it.
      drawHatch(open);
      const at = drawShelf(shown, shelfDx, shelfDy, clip);
      if (!swap && at) drawBooks(now, at);

      if (beacon && at && shelfDy < 40) {
        ctx.fillStyle = "rgba(255, 60, 40, 0.28)";
        ellipse(ctx, at.x + BEACON.x, at.y + BEACON.y, 9, 9);
        ctx.fillStyle = "rgba(255, 120, 90, 0.35)";
        ellipse(ctx, at.x + BEACON.x, at.y + BEACON.y, 4, 4);
      }

      dust = dust.filter((d) => now - d.born < d.life);
      for (const d of dust) {
        const age = (now - d.born) / 1000;
        const x = Math.round(d.x + d.vx * age);
        const y = Math.round(d.y + d.vy * age + 60 * age * age);
        ctx.fillStyle = d.color;
        ctx.fillRect(x, y, (now - d.born) / d.life < 0.5 ? 2 : 1, 1);
      }

      // Screen shake moves the whole scene, avatar included, in whole pixels.
      const el = shaker.current;
      if (el) {
        const k = now < shake.until ? shake.power : 0;
        const sx = k ? Math.round((Math.random() - 0.5) * 2 * k) : 0;
        const sy = k ? Math.round((Math.random() - 0.5) * 2 * k) : 0;
        el.style.transform = `translate(${sx * scale}px, ${sy * scale}px)`;
      }

      id = requestAnimationFrame(tick);
    });
    return () => {
      cancelAnimationFrame(id);
      // A new scale (a resize, a phone turned) restarts the loop. A swap it
      // was playing ends here: the new loop starts on the new shelf.
      if (swap) {
        setSwapping(false);
        report.current?.("settled", swap.to);
      }
    };
  }, [scale, shelfX]);

  return (
    <div
      className="study-scene"
      style={{ width: SCENE_W * scale, height: SCENE_H * scale }}
    >
      <div className="study-scene-shake" ref={shaker}>
        <canvas
          className="study-scene-art"
          ref={canvas}
          width={SCENE_W}
          height={SCENE_H}
          style={{ width: SCENE_W * scale, height: SCENE_H * scale }}
        />
        {!swapping && (
          <Books
            shelf={shelf}
            scale={scale}
            shelfX={shelfX}
            selected={selectedBook}
            hovered={hovered}
            titles={titles?.[shelf]}
            onClick={onBookClick}
          />
        )}
        {children}
      </div>
    </div>
  );
}

/**
 * One transparent button per book, over the canvas. The canvas draws hover,
 * focus and selection; the buttons give clicks, keyboard and screen readers.
 * One tab stop for the whole shelf; arrow keys move within it.
 */
function Books({
  shelf,
  scale,
  shelfX,
  selected,
  hovered,
  titles,
  onClick,
}: {
  shelf: ShelfName;
  scale: number;
  shelfX: number;
  selected: number | null;
  hovered: { current: number | null };
  titles?: Record<number, string>;
  onClick?: (index: number, rect: DOMRect) => void;
}) {
  const origin = shelfOrigin(shelf, shelfX);
  const books = BOOKS[shelf];
  const [focus, setFocus] = useState(0);
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (e: KeyboardEvent) => {
    const step = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -BOOKS_PER_ROW,
      ArrowDown: BOOKS_PER_ROW,
    }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const next = Math.min(books.length - 1, Math.max(0, focus + step));
    setFocus(next);
    refs.current[next]?.focus();
  };

  return (
    <fieldset
      className="study-books"
      aria-label={SHELF_TITLES[shelf]}
      onKeyDown={onKeyDown}
    >
      {books.map(([x, y, w, h], i) => (
        <button
          type="button"
          key={`${x},${y}`}
          ref={(el) => {
            refs.current[i] = el;
          }}
          className={
            titles?.[i] !== undefined
              ? "study-book study-book-filled"
              : "study-book"
          }
          title={titles?.[i] || undefined}
          data-book={i + 1}
          style={{
            left: (origin.x + x) * scale,
            top: (origin.y + y) * scale,
            width: w * scale,
            height: h * scale,
          }}
          tabIndex={i === (selected ?? focus) ? 0 : -1}
          aria-label={`Shelf ${Math.floor(i / BOOKS_PER_ROW) + 1}, book ${(i % BOOKS_PER_ROW) + 1}${
            titles?.[i] !== undefined
              ? `: ${titles[i] || "untitled"}`
              : ", empty"
          }`}
          aria-pressed={selected === i}
          onPointerEnter={() => {
            hovered.current = i;
          }}
          onPointerLeave={() => {
            if (hovered.current === i) hovered.current = null;
          }}
          onFocus={() => {
            hovered.current = i;
            setFocus(i);
          }}
          onBlur={() => {
            if (hovered.current === i) hovered.current = null;
          }}
          onClick={(e) => onClick?.(i, e.currentTarget.getBoundingClientRect())}
        />
      ))}
    </fieldset>
  );
}
