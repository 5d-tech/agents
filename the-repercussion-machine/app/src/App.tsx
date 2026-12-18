import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { BookList } from "./BookList";
import { OpenBook, type OpenBookHandle } from "./components/book";
import { type ChatMessage, ChatPanel, type LiveLine } from "./components/chat";
import {
  BOOKS_PER_ROW,
  SCENE_H,
  SCENE_W,
  SCHOLAR_SPOT,
  SHELF_SPOT,
  SHELF_TITLES,
  type ShelfName,
  StudyScene,
  type SwapPhase,
} from "./components/scene";
import {
  type Facing,
  PORTRAIT_STILL,
  ScholarAvatar,
  type ScholarAvatarHandle,
  type ScholarExpression,
  ScholarPortrait,
  type ScholarPose,
  STAGE_FLOOR_Y,
  STAGE_W,
  useScholarSpeech,
} from "./components/scholar_avatar";
import {
  BOOKS_PER_SHELF,
  type Book,
  bookIndex,
  bookKey,
  bookNumber,
  type Look,
  type Page,
  type Titles,
} from "./contract";
import { useMobile } from "./mobile";
import { canSend } from "./scene/bridge";
import { type Reaction, STAGE } from "./stage/config";
import { type Actors, useCuePlayer } from "./stage/useCuePlayer";
import { ask, requestReport, saveBook, useStudy } from "./store";

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const bookName = (shelf: ShelfName, i: number, title?: string) =>
  `${SHELF_TITLES[shelf]} · shelf ${Math.floor(i / BOOKS_PER_ROW) + 1}, book ${(i % BOOKS_PER_ROW) + 1}${title ? ` · ${title}` : ""}`;

/**
 * Largest scale that fits. On high-DPI screens it snaps to a whole number
 * of device pixels per scene pixel when that costs little room, so the pixel
 * grid stays even.
 */
function fitScale(
  w: number,
  h: number,
  sceneW: number = SCENE_W,
  sceneH: number = SCENE_H,
) {
  const max = Math.min(w / sceneW, h / sceneH);
  const dpr = window.devicePixelRatio || 1;
  const crisp = Math.floor(max * dpr) / dpr;
  return crisp >= max * 0.85 && crisp > 0 ? crisp : max;
}

/**
 * What a phone held upright shows, in scene pixels. The room view has the
 * window, the Scholar and the shelf, the last two moved left of their
 * desktop spots so all three fit. A tap on the shelf zooms to it, where its
 * books are big enough for a finger. `share` is how much of the screen's
 * height the scene may take.
 */
const PORTRAIT = {
  shelfX: 556,
  scholarX: 330,
  /** The room view's tap target: the shelf, a little wider and taller. */
  target: { w: 344, h: 414 },
  room: { x: 90, y: 40, w: 640, h: 500, share: 0.46 },
  shelf: { x: 402, y: 80, w: 310, h: 425, share: 0.54 },
};

interface Opened {
  shelf: ShelfName;
  index: number;
  /** Counts openings, so each one is a fresh book (see `key` below). */
  take: number;
  from: DOMRect | null;
  page: number;
  /** The writing as it was when opened, to tell whether it changed. */
  before: Page[];
}

/** The rect of a book on the shelf now shown, for the book to fly out of. */
function bookRect(index: number): DOMRect | null {
  const el = document.querySelectorAll<HTMLElement>(".study-book")[index];
  return el?.getBoundingClientRect() ?? null;
}

/** How long an `open` cue waits for a book the agent has not sent yet. */
const BOOK_WAIT_MS = 10_000;

const sameWriting = (a: Page[], b: Page[]) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Pages with any writing; a book of blank pages is empty. */
const written = (pages: Page[]) =>
  pages.some((p) => p.title.trim() || p.body.trim()) ? pages : [];

export function App() {
  const study = useStudy();
  const live = canSend(study.status);
  const mobile = useMobile();
  const [zoomed, setZoomed] = useState(false);
  const crop =
    mobile === "portrait" ? (zoomed ? PORTRAIT.shelf : PORTRAIT.room) : null;
  const shelfX = mobile === "portrait" ? PORTRAIT.shelfX : SHELF_SPOT.x;
  const scholarX = mobile === "portrait" ? PORTRAIT.scholarX : SCHOLAR_SPOT.x;

  // Layout.
  const [expanded, setExpanded] = useState(false);
  const [shelf, setShelf] = useState<ShelfName>("repercussion");
  const [instant, setInstant] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [listing, setListing] = useState(false);
  const [draft, setDraft] = useState<Page[]>([]);
  const bookHandle = useRef<OpenBookHandle>(null);
  const takes = useRef(0);
  // The latest of each, for cue scripts that await across renders.
  const now = useRef({ shelf, opened, draft, books: study.books });
  useEffect(() => {
    now.current = { shelf, opened, draft, books: study.books };
  });

  // The Scholar.
  const [pose, setPose] = useState<ScholarPose>("auto");
  const [facing, setFacing] = useState<Facing>("right");
  const [expression, setExpression] = useState<ScholarExpression>("neutral");
  const [motes, setMotes] = useState<boolean | "surge">(true);
  const [thought, setThought] = useState(false);
  const avatar = useRef<ScholarAvatarHandle>(null);

  // Conversation.
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [active, setActive] = useState<ChatMessage | null>(null);
  const [take, setTake] = useState(0);
  const speech = useScholarSpeech(active?.text ?? null, {
    take,
    cps: STAGE.voice.lettersPerSecond,
  });
  const liveLine: LiveLine | null = active
    ? { id: active.id, shown: speech.shown, done: speech.done }
    : null;

  // Waiters the cue player holds until a line, a swap or a book finishes.
  const spoken = useRef<(() => void) | null>(null);
  const settled = useRef<(() => void) | null>(null);
  const closed = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (speech.done && spoken.current) {
      const done = spoken.current;
      spoken.current = null;
      // A beat to read the line before the next cue.
      window.setTimeout(done, 450);
    }
  }, [speech.done]);

  const applyLook = useCallback((look: Look) => {
    if (look.expression) setExpression(look.expression);
    if (look.pose) setPose(look.pose);
    if (look.facing) setFacing(look.facing);
    if (look.thought !== undefined) setThought(look.thought);
    if (look.motes !== undefined) setMotes(look.motes);
  }, []);

  // The stage's own reactions (stage.json): a look, and a nod, start or
  // gesture, played at once without waiting for the agent.
  const react = useCallback(
    (name: Reaction) => {
      for (const { look, action } of STAGE.reactions[name]) {
        applyLook(look);
        if (action?.kind === "nod") avatar.current?.nod();
        if (action?.kind === "startle") avatar.current?.startle();
        if (action?.kind === "gesture") avatar.current?.gesture(action.gesture);
      }
    },
    [applyLook],
  );

  // Closing a book you changed on an editable shelf saves it. `book.save`
  // carries no shelf: the repercussion shelf is the one the contract saves.
  const closeBook = useCallback(() => {
    const { opened: o, draft: pages } = now.current;
    if (o?.shelf === "repercussion" && STAGE.shelves[o.shelf].editable) {
      const kept = written(pages);
      if (!sameWriting(kept, written(o.before)))
        saveBook({
          shelf: "repercussion",
          book: bookNumber(o.index),
          title: kept[0]?.title.trim() ?? "",
          pages: kept,
        } satisfies Book);
    }
    setOpened(null);
    now.current.opened = null;
    closed.current?.();
    closed.current = null;
  }, []);

  const openBook = useCallback(
    (on: ShelfName, index: number, from: DOMRect | null, page = 1) => {
      const before = study.books[bookKey(on, bookNumber(index))]?.pages ?? [];
      takes.current += 1;
      const next = {
        shelf: on,
        index,
        from,
        page,
        before,
        take: takes.current,
      };
      setDraft(before);
      setOpened(next);
      now.current = { ...now.current, opened: next, draft: before };
    },
    [study.books],
  );

  const say = (id: string, text: string, isInstant: boolean) => {
    const msg: ChatMessage = { id, role: "scholar", text };
    setMessages((m) => (m.some((x) => x.id === id) ? m : [...m, msg]));
    setThought(false);
    if (isInstant) return Promise.resolve();
    setActive(msg);
    setTake((t) => t + 1);
    return new Promise<void>((resolve) => {
      spoken.current = resolve;
    });
  };

  const closeOpen = () =>
    new Promise<void>((resolve) => {
      if (!bookHandle.current) return resolve();
      // A close already running must still resolve its own waiter.
      const earlier = closed.current;
      closed.current = () => {
        earlier?.();
        resolve();
      };
      bookHandle.current.close();
    });

  const toShelf = async (to: ShelfName, isInstant: boolean) => {
    if (to === now.current.shelf) return;
    if (now.current.opened) await closeOpen();
    if (isInstant) {
      setInstant(true);
      setShelf(to);
      now.current.shelf = to;
      return;
    }
    setInstant(false);
    await new Promise<void>((resolve) => {
      settled.current = resolve;
      setShelf(to);
    });
    now.current.shelf = to;
  };

  /**
   * Until the book is on its shelf: a green book is the agent's to send, and
   * it may arrive after the cue that opens it. A red book may be opened empty
   * for the creator to write in.
   */
  const arrived = async (on: ShelfName, book: number) => {
    if (STAGE.shelves[on].editable) return;
    const until = Date.now() + BOOK_WAIT_MS;
    while (!now.current.books[bookKey(on, book)] && Date.now() < until)
      await wait(100);
  };

  const open = async (on: ShelfName, book: number, page: number) => {
    if (on !== now.current.shelf) await toShelf(on, false);
    await arrived(on, book);
    const o = now.current.opened;
    // Already open: point at it rather than close and reopen it, and turn it
    // to the page the cue names. A book that is closing cannot turn: it falls
    // through to be closed and opened again at that page.
    if (
      o?.shelf === on &&
      o.index === bookIndex(book) &&
      bookHandle.current?.goTo(page)
    ) {
      avatar.current?.gesture("right");
      return wait(900);
    }
    if (o) await closeOpen();
    // Let the shelf render its books before measuring one.
    await new Promise((r) => requestAnimationFrame(r));
    const index = bookIndex(book);
    openBook(on, index, bookRect(index), page);
    avatar.current?.gesture("right");
    await wait(1000);
  };

  // A movement takes a beat, so the next cue doesn't land mid-movement.
  const beat = (isInstant: boolean, ms: number, move: () => void) => {
    if (isInstant) return;
    move();
    return wait(ms);
  };

  const actors: Actors = {
    user: (id, text, isInstant) => {
      setMessages((m) =>
        m.some((x) => x.id === id) ? m : [...m, { id, role: "user", text }],
      );
      // He listens, then considers until his answer arrives.
      if (!isInstant) react("userInput");
    },
    look: applyLook,
    perform: {
      say: (a, cue) => say(cue.id, a.text, cue.instant),
      gesture: (a, cue) =>
        beat(cue.instant, 900, () => avatar.current?.gesture(a.gesture)),
      nod: (_, cue) => beat(cue.instant, 600, () => avatar.current?.nod()),
      startle: (_, cue) =>
        beat(cue.instant, 400, () => avatar.current?.startle()),
      shelf: (a, cue) => toShelf(a.shelf, cue.instant),
      // A book opened in the past stays closed when the scene is restored.
      open: (a, cue) =>
        cue.instant ? undefined : open(a.shelf, a.book, a.page),
      close: (_, cue) => (cue.instant ? undefined : closeOpen()),
      wait: (a, cue) => (cue.instant ? undefined : wait(a.ms)),
    },
  };

  const playing = useCuePlayer(study.timeline, actors);

  // Considering lasts only while a turn or a script runs: a turn that ended
  // without a cue lets him rest.
  const busy = study.status.busy;
  const working = busy || playing;
  const shownThought = thought && working;
  const shownMotes = motes === "surge" && !working ? true : motes;
  const shownExpression =
    expression === "pondering" && !working ? "neutral" : expression;

  // The trapdoor swap: he turns to watch the shelves change.
  const onSwap = useCallback(
    (phase: SwapPhase) => {
      if (phase === "rumble") {
        setSwapping(true);
        react("swapStart");
      }
      if (phase === "settled") {
        setSwapping(false);
        react("swapEnd");
        settled.current?.();
        settled.current = null;
      }
    },
    [react],
  );

  const pickBook = useCallback(
    (i: number, from: DOMRect | null) => {
      openBook(shelf, i, from);
      react("bookPicked");
    },
    [shelf, openBook, react],
  );
  const closeList = useCallback(() => setListing(false), []);

  // Space skips the line being typed, as in the games.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== " " || !active || speech.done) return;
      if (
        e.target instanceof Element &&
        e.target.closest("textarea, input, button")
      )
        return;
      e.preventDefault();
      speech.finish();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, speech]);

  // Fit the scene into whatever room the chat leaves.
  const stage = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => {
      const pad = parseFloat(getComputedStyle(el).paddingLeft) * 2;
      setScale(
        crop
          ? fitScale(
              el.clientWidth - pad,
              window.innerHeight * crop.share,
              crop.w,
              crop.h,
            )
          : fitScale(el.clientWidth - pad, el.clientHeight - pad),
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [crop]);

  const otherShelf: ShelfName =
    shelf === "repercussion" ? "lore" : "repercussion";
  const titles = {
    repercussion: byIndex(study.shelves.repercussion),
    lore: byIndex(study.shelves.lore),
  };
  const openKey = opened
    ? bookKey(opened.shelf, bookNumber(opened.index))
    : null;
  const unsaved = study.unsaved.length > 0;
  const thinking = study.status.mode === "live" && busy && !playing;
  const editable = STAGE.shelves[shelf].editable;
  const listed = Object.keys(titles[shelf])
    .map(Number)
    .sort((a, b) => a - b);
  const blank = editable
    ? (Array.from({ length: BOOKS_PER_SHELF }, (_, i) => i).find(
        (i) => titles[shelf][i] === undefined,
      ) ?? null)
    : null;

  // The frame's size, and how far the scene behind it is shifted.
  const cropStyle: (CSSProperties & Record<`--${string}`, string>) | undefined =
    crop
      ? {
          width: crop.w * scale,
          height: crop.h * scale,
          "--crop-x": `${-crop.x * scale}px`,
          "--crop-y": `${-crop.y * scale}px`,
        }
      : undefined;

  return (
    <div
      className={`app app-chat-right${mobile ? ` app-mobile app-${mobile}` : ""}`}
    >
      <ChatPanel
        side={mobile === "portrait" ? "bottom" : "right"}
        mobile={!!mobile}
        expanded={expanded}
        onExpandedChange={setExpanded}
        messages={messages}
        live={liveLine}
        thinking={thinking}
        disabled={!live}
        onSend={(text) => {
          ask(text);
        }}
        onSkip={speech.finish}
        suggestions={STAGE.suggestions}
        portrait={(size) => (
          <ScholarPortrait
            expression={shownExpression}
            viseme={speech.viseme}
            pixelScale={size === "large" ? 2 : 1}
          />
        )}
        thumbnail={PORTRAIT_STILL}
      />

      <main className="app-main">
        <div className="app-hud">
          <button
            type="button"
            id="shelf-swap"
            className="app-lever"
            disabled={swapping || !!opened || playing}
            onClick={() => {
              setInstant(false);
              setShelf(otherShelf);
            }}
          >
            ⇄ {SHELF_TITLES[otherShelf]}
          </button>
          {mobile && (
            <button
              type="button"
              id="book-list"
              disabled={swapping || !!opened}
              onClick={() => setListing(true)}
            >
              Books
            </button>
          )}
          <button
            type="button"
            id="report"
            disabled={
              !live || playing || Object.keys(titles.repercussion).length === 0
            }
            onClick={() => {
              requestReport();
            }}
            aria-label={mobile ? STAGE.report.button : undefined}
          >
            {mobile ? "Report" : STAGE.report.button}
          </button>
        </div>

        <div className="app-stage" id="study" ref={stage}>
          <div
            className={crop ? "app-frame app-crop" : "app-frame"}
            style={cropStyle}
          >
            <StudyScene
              shelf={shelf}
              scale={scale}
              instant={instant}
              onSwap={onSwap}
              selectedBook={opened?.shelf === shelf ? opened.index : null}
              titles={titles}
              onBookClick={pickBook}
              shelfX={shelfX}
            >
              <div
                id="scholar"
                className="app-avatar"
                style={{
                  left: (scholarX - STAGE_W / 2) * scale,
                  top: (SCHOLAR_SPOT.floorY - STAGE_FLOOR_Y) * scale,
                }}
              >
                <ScholarAvatar
                  ref={avatar}
                  pose={pose}
                  facing={facing}
                  expression={shownExpression}
                  viseme={speech.viseme}
                  motes={shownMotes}
                  thought={shownThought}
                  pixelScale={scale}
                />
              </div>
              {crop === PORTRAIT.room && (
                <button
                  type="button"
                  id="shelf-zoom"
                  className="app-zoom"
                  aria-label={`Zoom in to ${SHELF_TITLES[shelf]}`}
                  disabled={swapping}
                  style={{
                    left: (shelfX - PORTRAIT.target.w / 2) * scale,
                    top: (SHELF_SPOT.floorY - PORTRAIT.target.h) * scale,
                    width: PORTRAIT.target.w * scale,
                    height: PORTRAIT.target.h * scale,
                  }}
                  onClick={() => setZoomed(true)}
                />
              )}
            </StudyScene>
          </div>
        </div>

        {crop ? (
          <div className="app-note-row">
            {zoomed && (
              <button
                type="button"
                id="room-back"
                className="app-back"
                disabled={swapping}
                onClick={() => setZoomed(false)}
              >
                ‹ Back to the room
              </button>
            )}
            <p id="note" className="app-note" aria-live="polite">
              {note(shelf, !!opened, unsaved, study.status.mode, !zoomed, true)}
            </p>
          </div>
        ) : (
          <p id="note" className="app-note" aria-live="polite">
            {note(shelf, !!opened, unsaved, study.status.mode, false, !!mobile)}
          </p>
        )}

        {listing && !opened && (
          <BookList
            shelf={SHELF_TITLES[shelf]}
            books={listed.map((i) => ({
              index: i,
              label: `${titles[shelf][i] || "Untitled"} · shelf ${Math.floor(i / BOOKS_PER_ROW) + 1}, book ${(i % BOOKS_PER_ROW) + 1}`,
            }))}
            blank={blank}
            onPick={(i) => {
              setListing(false);
              pickBook(i, bookRect(i));
            }}
            onClose={closeList}
          />
        )}

        {opened && (
          <OpenBook
            key={`${opened.shelf}:${opened.index}:${opened.take}`}
            ref={bookHandle}
            binding={STAGE.shelves[opened.shelf].binding}
            label={bookName(
              opened.shelf,
              opened.index,
              study.books[openKey ?? ""]?.title,
            )}
            pages={
              STAGE.shelves[opened.shelf].editable
                ? draft
                : (study.books[openKey ?? ""]?.pages ?? [])
            }
            onPagesChange={setDraft}
            readOnly={
              !STAGE.shelves[opened.shelf].editable ||
              study.status.mode !== "live"
            }
            page={opened.page}
            from={opened.from}
            onClose={closeBook}
            single={!!mobile}
          />
        )}
      </main>
    </div>
  );
}

/** The shelf's titles keyed by 0-based book index instead of book number. */
function byIndex(titles: Titles): Titles {
  const out: Titles = {};
  for (const [book, title] of Object.entries(titles))
    out[bookIndex(Number(book))] = title;
  return out;
}

/**
 * The line under the shelf: what to do next, or why you can't. On a phone
 * (`touch`) it says tap, and in the room view (`room`) it points to the shelf.
 */
function note(
  shelf: ShelfName,
  open: boolean,
  unsaved: boolean,
  mode: string,
  room = false,
  touch = false,
) {
  if (mode === "readOnly") return STAGE.notes.readOnly;
  if (unsaved) return STAGE.notes.saving;
  if (open) return "";
  if (room) return "Tap the shelf to choose a book.";
  // The stage's notes are written for a mouse.
  const text = STAGE.shelves[shelf].note;
  return touch ? text.replace(/\bClick\b/g, "Tap") : text;
}
