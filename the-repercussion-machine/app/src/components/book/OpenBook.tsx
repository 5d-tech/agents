import {
  type CSSProperties,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import closedGreen from "./assets/closed_green.png";
import closedRed from "./assets/closed_red.png";
import openGreen from "./assets/open_green.png";
import openRed from "./assets/open_red.png";
import turnGreen from "./assets/turn_green.png";
import turnRed from "./assets/turn_red.png";
import { ART } from "./layout.generated";
import { Page } from "./Page";
import { goToAction, queuedSpread, spreadFor } from "./spread";
import {
  type BookBinding,
  type BookPage,
  blankPage,
  type OpenBookHandle,
} from "./types";
import "./OpenBook.css";

const ART_OPEN = {
  red: openRed,
  green: openGreen,
} satisfies Record<BookBinding, string>;
const ART_CLOSED = {
  red: closedRed,
  green: closedGreen,
} satisfies Record<BookBinding, string>;
const ART_TURN = {
  red: turnRed,
  green: turnGreen,
} satisfies Record<BookBinding, string>;

const [BOOK_W, BOOK_H] = ART.open.size;
const ASPECT = BOOK_W / BOOK_H;
const PAD = 24; // px around the book inside its container
const BAR = 44; // px under the book for the page controls

const TURN_FRAME_MS = 80; // per frame of the page-turn strip

// One page at a time (`single`): the window onto the spread, as fractions of
// its width. Each side shows its page and a little of the book around it.
const SINGLE_W = 0.44;
const SINGLE_LEFT = { left: 0.06, right: 0.5 } satisfies Record<Side, number>;
const SINGLE_PAD = 8;
const SINGLE_BAR = 56; // the controls under the book
const SINGLE_SIDE = 142; // or beside it, on a phone on its side (OpenBook.css)
const SWIPE_PX = 50;

const REDUCED =
  "matchMedia" in globalThis &&
  matchMedia("(prefers-reduced-motion: reduce)").matches;

type Side = "left" | "right";
type Phase = "opening" | "open" | "closing";

interface Turn {
  dir: 1 | -1;
  /** Frame of the turn strip: lift, rise, cross, lower. */
  frame: number;
}

/** Percent placement of a page on the spread. */
function pageStyle(side: Side): CSSProperties {
  const [x, y, w, h] = ART.open.pages[side].rect;
  return {
    left: `${x * 100}%`,
    top: `${y * 100}%`,
    width: `${w * 100}%`,
    height: `${h * 100}%`,
  };
}

/**
 * The turning leaf: one frame of the strip, laid over the whole spread (it
 * rises above the book). Turning back plays the same frames mirrored.
 */
function leafStyle(turn: Turn, binding: BookBinding): CSSProperties {
  const { frames, size, headroom } = ART.turn;
  return {
    left: 0,
    width: "100%",
    top: `${(-headroom / BOOK_H) * 100}%`,
    height: `${(size[1] / BOOK_H) * 100}%`,
    backgroundImage: `url(${ART_TURN[binding]})`,
    backgroundSize: `${frames * 100}% 100%`,
    backgroundPosition: `${(turn.frame / (frames - 1)) * 100}% 0`,
    transform: turn.dir === -1 ? "scaleX(-1)" : undefined,
  };
}

/**
 * A book opened to a two-page spread you can write in.
 *
 * It fills its positioned parent (dimming it) and fits the spread inside,
 * so the parent decides how much of the page it takes. Controlled: `pages`
 * in, `onPagesChange` out. Each page is its own writing (title and body);
 * a long body scrolls within its page. "New page" adds one.
 *
 * Opening: the closed book flies from `from` (a screen rect, e.g. the book on
 * the shelf) to the middle and falls open. Closing plays that backwards, then
 * calls `onClose`. Esc, the close button, a click outside the book and
 * `ref.close()` close it.
 *
 * `readOnly` shows the pages without letting you write or add pages.
 * `page` (1-based) is the page it opens at.
 *
 * `single` shows one page at a time, for a phone: the text is at least 16px,
 * next and previous move a page (sliding across a spread, turning the leaf
 * between spreads), a swipe turns too, and the book does not take focus
 * when it opens, so the keyboard stays down until you tap a page.
 */
export function OpenBook({
  binding,
  label,
  pages,
  onPagesChange,
  readOnly = false,
  page = 1,
  from = null,
  onClose,
  single = false,
  ref,
}: {
  binding: BookBinding;
  /** Accessible name, e.g. the shelf and book number. */
  label: string;
  pages: BookPage[];
  onPagesChange?: (pages: BookPage[]) => void;
  readOnly?: boolean;
  page?: number;
  from?: DOMRect | null;
  onClose: () => void;
  single?: boolean;
  ref?: Ref<OpenBookHandle>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const spread = useRef<HTMLDivElement>(null);
  const closed = useRef<HTMLImageElement>(null);
  const firstBody = useRef<HTMLTextAreaElement>(null);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [phase, setPhase] = useState<Phase>("opening");
  // Each side shows its own spread so a turn can reveal one side at a time.
  const [shown, setShown] = useState(() => {
    const at = spreadFor(page, pages.length);
    return { left: at, right: at };
  });
  const [turn, setTurn] = useState<Turn | null>(null);
  // Set at once when a turn starts (state lags a render), so `goTo` can tell.
  const turning = useRef(false);
  // A `goTo` that came during a turn: the spread to go to when it ends.
  const queued = useRef<number | undefined>(undefined);

  const book = pages.length >= 1 ? pages : [blankPage()];
  const spreads = Math.ceil(book.length / 2);
  const at = shown.left;
  // The page shown when `single`, 0-based.
  const [view, setView] = useState(() =>
    Math.max(0, Math.min(page - 1, book.length - 1)),
  );
  const viewSide: Side = view % 2 ? "right" : "left";
  // A page asked for (0-based) whose spread is not on screen yet: `view`
  // moves to it once its turn ends. The latest request wins.
  const viewWanted = useRef<number | null>(null);

  // Fit the spread into the container.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      if (single) {
        // The bar sits beside the book when the book is laid out in a row.
        const row = getComputedStyle(el).flexDirection === "row";
        const room = {
          w: el.clientWidth - SINGLE_PAD * 2 - (row ? SINGLE_SIDE : 0),
          h: el.clientHeight - SINGLE_PAD * 2 - (row ? 0 : SINGLE_BAR),
        };
        const win = Math.max(0, Math.min(room.w, room.h * ASPECT * SINGLE_W));
        const w = win / SINGLE_W;
        setSize({ w: Math.round(w), h: Math.round(w / ASPECT) });
        return;
      }
      const w = Math.max(
        0,
        Math.min(
          el.clientWidth - PAD * 2,
          (el.clientHeight - PAD * 2 - BAR) * ASPECT,
        ),
      );
      setSize({ w: Math.round(w), h: Math.round(w / ASPECT) });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [single]);

  /** Where `from` sits relative to the middle of the spread, for the flight. */
  const flight = useCallback(() => {
    const el = root.current;
    const img = closed.current;
    if (!el || !img) return null;
    const box = el.getBoundingClientRect();
    const cx = box.left + box.width / 2;
    const cy = box.top + (box.height - BAR) / 2;
    const start = from ?? new DOMRect(cx - 20, cy - 15, 40, 30);
    const k = start.width / img.offsetWidth;
    return {
      x: start.left + start.width / 2 - cx,
      y: start.top + start.height / 2 - cy,
      k,
    };
  }, [from]);

  // Open: fly in, fall open, then the pages appear.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || size.w === 0) return;
    opened.current = true;
    const img = closed.current;
    const sp = spread.current;
    const f = flight();
    if (REDUCED || !img || !sp || !f) {
      setPhase("open");
      return;
    }
    // A cancelled animation rejects; the book still ends up open.
    (async () => {
      await img.animate(
        [
          {
            transform: `translate(${f.x}px, ${f.y}px) scale(${f.k})`,
            opacity: 0.6,
          },
          {
            transform: "translate(0, -24px) scale(1.06)",
            opacity: 1,
            offset: 0.75,
          },
          { transform: "translate(0, 0) scale(1)", opacity: 1 },
        ],
        { duration: 460, easing: "steps(9, end)", fill: "forwards" },
      ).finished;
      await img.animate(
        [{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }],
        {
          duration: 140,
          easing: "steps(3, end)",
          fill: "forwards",
        },
      ).finished;
      sp.style.visibility = "visible";
      await sp.animate(
        [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }],
        {
          duration: 220,
          easing: "steps(4, end)",
          fill: "backwards",
        },
      ).finished;
    })()
      .catch(() => {})
      .finally(() => setPhase("open"));
  }, [size.w, flight]);

  useEffect(() => {
    if (phase === "open" && !readOnly && !single)
      firstBody.current?.focus({ preventScroll: true });
  }, [phase, readOnly, single]);

  // After "New page", focus that page's title once it is on screen (and,
  // one page at a time, once it is the page shown: an inert page can't take
  // focus).
  const focusTitle = useRef<number | null>(null);
  useEffect(() => {
    const i = focusTitle.current;
    if (i === null || turn) return;
    const el = root.current?.querySelector<HTMLInputElement>(
      `[data-page="${i}"] .book-title`,
    );
    if (el && !el.closest("[inert]")) {
      el.focus();
      focusTitle.current = null;
    }
  });

  // A close asked for while the book is still opening waits for it to open,
  // so the caller's onClose always comes.
  const closeWhenOpen = useRef(false);
  const close = useCallback(async () => {
    if (phase === "opening") {
      closeWhenOpen.current = true;
      return;
    }
    if (phase !== "open") return;
    setPhase("closing");
    const img = closed.current;
    const sp = spread.current;
    const f = flight();
    // A cancelled animation rejects; the book still closes.
    if (!REDUCED && img && sp && f) {
      try {
        await sp.animate(
          [{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }],
          {
            duration: 180,
            easing: "steps(4, end)",
            fill: "forwards",
          },
        ).finished;
        img.style.visibility = "visible";
        await img.animate(
          [{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }],
          {
            duration: 120,
            easing: "steps(3, end)",
            fill: "forwards",
          },
        ).finished;
        await img.animate(
          [
            { transform: "translate(0, 0) scale(1)", opacity: 1 },
            {
              transform: `translate(${f.x}px, ${f.y}px) scale(${f.k})`,
              opacity: 0.4,
            },
          ],
          { duration: 360, easing: "steps(7, end)", fill: "forwards" },
        ).finished;
      } catch {}
    }
    onClose();
  }, [phase, flight, onClose]);

  useEffect(() => {
    if (phase !== "open" || !closeWhenOpen.current) return;
    closeWhenOpen.current = false;
    close();
  }, [phase, close]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const setPage = (index: number, changed: BookPage) => {
    const next = book.slice();
    next[index] = changed;
    onPagesChange?.(next);
  };

  const canNext = at < spreads - 1;
  const canPrev = at > 0;

  /**
   * Flip to spread `target` with the turn strip. The near side shows the new
   * spread from the start (the leaf lifting off it uncovers it); the far side
   * changes once the leaf has landed on it.
   */
  const flipTo = async (target: number) => {
    if (turning.current || phase !== "open" || target === at) return;
    turning.current = true;
    const dir = target > at ? 1 : -1;
    const near: Side = dir === 1 ? "right" : "left";
    const far: Side = dir === 1 ? "left" : "right";
    if (REDUCED) {
      setShown({ left: target, right: target });
      turning.current = false;
      return;
    }
    setShown((s) => ({ ...s, [near]: target }));
    for (let frame = 0; frame < ART.turn.frames; frame++) {
      setTurn({ dir, frame });
      await wait(TURN_FRAME_MS);
    }
    setShown((s) => ({ ...s, [far]: target }));
    turning.current = false;
    setTurn(null);
  };

  // When a turn ends, go to the spread a `goTo` asked for during it.
  useEffect(() => {
    if (turn) return;
    const next = queuedSpread(queued.current, at);
    queued.current = undefined;
    if (next !== undefined) flipTo(next);
  });

  // Keep `view` on the open spread: the page asked for once its turn ends,
  // or else the spread's first page (after a turn in two-page mode, say).
  useEffect(() => {
    if (turn || turning.current) return;
    const want = viewWanted.current;
    if (want !== null) {
      if (Math.floor(want / 2) !== at) return;
      viewWanted.current = null;
      setView(want);
    } else if (Math.floor(view / 2) !== at) setView(at * 2);
  }, [turn, at, view]);

  /** Show page `index` (0-based) when `single`: now, or after the turn to it. */
  const wantPage = (index: number) => {
    if (Math.floor(index / 2) === at && !turning.current) {
      viewWanted.current = null;
      setView(index);
    } else viewWanted.current = index;
  };

  /**
   * Go to the spread holding `target` (1-based). An opening book just starts
   * there; a turn in progress keeps the target for when it ends. False when
   * the book is closing and so cannot show the page.
   */
  const goTo = (target: number) => {
    const spread = spreadFor(target, book.length);
    const action = goToAction(phase, turning.current);
    if (action !== "reopen")
      wantPage(Math.max(0, Math.min(target - 1, book.length - 1)));
    if (action === "start") setShown({ left: spread, right: spread });
    else if (action === "flip") flipTo(spread);
    else if (action === "queue") queued.current = spread;
    return action !== "reopen";
  };

  useImperativeHandle(ref, () => ({ close, goTo }));

  const turnPage = (dir: 1 | -1) => {
    if ((dir === 1 && canNext) || (dir === -1 && canPrev)) flipTo(at + dir);
  };

  /** One page at a time: slide within a spread, turn the leaf between them. */
  const canNextPage = view < book.length - 1;
  const canPrevPage = view > 0;
  /** Show page `target` (0-based) by itself, turning the leaf if it is on another spread. */
  const goPage = (target: number) => {
    if (turn || phase !== "open" || target < 0 || target >= book.length) return;
    wantPage(target);
    flipTo(Math.floor(target / 2));
  };

  /** Add a blank page after the last one and flip to it. */
  const addPage = () => {
    if (readOnly || turn || phase !== "open") return;
    const index = book.length;
    onPagesChange?.([...book, blankPage()]);
    focusTitle.current = index;
    wantPage(index);
    flipTo(Math.floor(index / 2));
  };

  const swipe = useRef<{ x: number; y: number } | null>(null);

  const pagesVisible = phase === "open";

  return (
    <div
      ref={root}
      className={`book book-${phase}${single ? " book-single" : ""}`}
      role="dialog"
      aria-modal="false"
      aria-label={label}
      onPointerDown={(e) => {
        if (e.target === root.current) close();
      }}
    >
      <div
        className="book-stage"
        style={{ width: single ? size.w * SINGLE_W : size.w, height: size.h }}
        onPointerDown={
          single
            ? (e) => {
                swipe.current = { x: e.clientX, y: e.clientY };
              }
            : undefined
        }
        onPointerUp={
          single
            ? (e) => {
                const s = swipe.current;
                swipe.current = null;
                if (!s) return;
                const dx = e.clientX - s.x;
                const dy = e.clientY - s.y;
                if (
                  Math.abs(dx) > SWIPE_PX &&
                  Math.abs(dx) > Math.abs(dy) * 1.5
                )
                  goPage(view + (dx < 0 ? 1 : -1));
              }
            : undefined
        }
      >
        <img
          ref={closed}
          className="book-closed"
          src={ART_CLOSED[binding]}
          alt=""
          style={{
            width: size.w * 0.42,
            visibility: phase === "open" ? "hidden" : undefined,
          }}
        />
        <div
          ref={spread}
          className="book-spread"
          style={{
            backgroundImage: `url(${ART_OPEN[binding]})`,
            visibility: phase === "opening" && !REDUCED ? "hidden" : undefined,
            ...(single && {
              right: "auto",
              width: `${100 / SINGLE_W}%`,
              left: `${(-SINGLE_LEFT[viewSide] / SINGLE_W) * 100}%`,
            }),
          }}
        >
          {pagesVisible &&
            (["left", "right"] as const).map((side) => {
              const index = shown[side] * 2 + (side === "right" ? 1 : 0);
              if (index >= book.length) {
                return (
                  <div
                    key={`${side}-blank`}
                    className="book-page book-page-empty"
                    style={pageStyle(side)}
                    // Never the page shown one at a time: the bar has "New page".
                    inert={single ? true : undefined}
                  >
                    {!readOnly && (
                      <button type="button" onClick={addPage} disabled={!!turn}>
                        ＋ New page
                      </button>
                    )}
                  </div>
                );
              }
              return (
                <Page
                  key={`${side}-${index}`}
                  index={index}
                  page={book[index]}
                  number={index + 1}
                  bands={ART.open.pages[side]}
                  style={pageStyle(side)}
                  readOnly={readOnly}
                  onChange={(p) => setPage(index, p)}
                  bodyRef={
                    side === "left" && index === 0 ? firstBody : undefined
                  }
                  inert={single && side !== viewSide ? true : undefined}
                />
              );
            })}
          {turn && (
            <div
              className="book-leaf"
              style={leafStyle(turn, binding)}
              aria-hidden
            />
          )}
        </div>
      </div>

      <div
        className="book-bar"
        style={{ visibility: pagesVisible ? "visible" : "hidden" }}
      >
        {single ? (
          <>
            <button
              type="button"
              id="book-prev"
              onClick={() => goPage(view - 1)}
              disabled={!canPrevPage || !!turn}
              aria-label="Previous page"
            >
              ◂
            </button>
            <span>
              Page {view + 1} of {book.length}
            </span>
            <button
              type="button"
              id="book-next"
              onClick={() => goPage(view + 1)}
              disabled={!canNextPage || !!turn}
              aria-label="Next page"
            >
              ▸
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              id="book-prev"
              onClick={() => turnPage(-1)}
              disabled={!canPrev || !!turn}
              aria-label="Previous pages"
            >
              ◂
            </button>
            <span>
              {at * 2 + 2 <= book.length
                ? `Pages ${at * 2 + 1}–${at * 2 + 2}`
                : `Page ${at * 2 + 1}`}{" "}
              of {book.length}
            </span>
            <button
              type="button"
              id="book-next"
              onClick={() => turnPage(1)}
              disabled={!canNext || !!turn}
              aria-label="Next pages"
            >
              ▸
            </button>
          </>
        )}
        {!readOnly && (
          <button
            type="button"
            id="book-add"
            className="book-add"
            onClick={addPage}
            disabled={!!turn}
          >
            ＋ New page
          </button>
        )}
        <button
          type="button"
          id="book-close"
          className="book-close"
          onClick={close}
          aria-label="Close the book"
        >
          Close ✕
        </button>
      </div>
    </div>
  );
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
