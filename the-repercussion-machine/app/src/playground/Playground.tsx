import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type BookBinding, OpenBook } from "../components/book";
import {
  type ChatMessage,
  ChatPanel,
  type ChatSide,
  type LiveLine,
} from "../components/chat";
import {
  BOOKS_PER_ROW,
  SCENE_H,
  SCENE_W,
  SCHOLAR_SPOT,
  SHELF_TITLES,
  type ShelfName,
  StudyScene,
  type SwapPhase,
} from "../components/scene";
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
} from "../components/scholar_avatar";
import { blip } from "./blip";
import { GREETING, PROMPTS, type Reply, replyTo } from "./replies";
import { useBookPages } from "./useBookPages";

const EXPRESSIONS: ScholarExpression[] = [
  "neutral",
  "smile",
  "laugh",
  "serene",
  "pondering",
  "concerned",
  "stern",
  "surprised",
  "worried",
  "angry",
  "skeptical",
  "grave",
];
const POSES: ScholarPose[] = [
  "auto",
  "behind",
  "clasped",
  "chin",
  "sides",
  "stand",
  "ponder",
  "profile",
];
type Motes = boolean | "surge";

const BINDING = {
  repercussion: "red",
  lore: "green",
} satisfies Record<ShelfName, BookBinding>;

const bookName = (shelf: ShelfName, i: number) =>
  `${SHELF_TITLES[shelf]} · shelf ${Math.floor(i / BOOKS_PER_ROW) + 1}, book ${(i % BOOKS_PER_ROW) + 1}`;

/**
 * Largest scale that fits. On high-DPI screens it snaps to a whole number
 * of device pixels per scene pixel when that costs little room, so the pixel
 * grid stays even.
 */
function fitScale(w: number, h: number) {
  const max = Math.min(w / SCENE_W, h / SCENE_H);
  const dpr = window.devicePixelRatio || 1;
  const crisp = Math.floor(max * dpr) / dpr;
  return crisp >= max * 0.85 && crisp > 0 ? crisp : max;
}

let nextId = 0;
const id = () => `m${nextId++}`;

export function Playground() {
  // Layout.
  const [side, setSide] = useState<ChatSide>("right");
  const [expanded, setExpanded] = useState(false);
  const [devOpen, setDevOpen] = useState(false);
  const [shelf, setShelf] = useState<ShelfName>("repercussion");
  const [swapping, setSwapping] = useState(false);
  const [book, setBook] = useState<number | null>(null);
  const [opened, setOpened] = useState<{
    shelf: ShelfName;
    index: number;
    from: DOMRect;
  } | null>(null);
  const pages = useBookPages();

  // The Scholar.
  const [pose, setPose] = useState<ScholarPose>("auto");
  const [facing, setFacing] = useState<Facing>("right");
  const [expression, setExpression] = useState<ScholarExpression>("neutral");
  const [motes, setMotes] = useState<Motes>(true);
  const [thought, setThought] = useState(false);
  const [talking, setTalking] = useState(false);
  const [sound, setSound] = useState(false);
  const avatar = useRef<ScholarAvatarHandle>(null);

  // Conversation.
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [thinking, setThinking] = useState(false);
  const [active, setActive] = useState<ChatMessage | null>(null);
  const [take, setTake] = useState(0);
  const speech = useScholarSpeech(active?.text ?? null, {
    take,
    cps: 52,
    onLetter: sound ? (_, i) => blip(i) : undefined,
  });
  const live: LiveLine | null = active
    ? { id: active.id, shown: speech.shown, done: speech.done }
    : null;

  const speak = useCallback((reply: Reply) => {
    const msg: ChatMessage = { id: id(), role: "scholar", text: reply.text };
    setMessages((m) => [...m, msg]);
    setExpression(reply.expression);
    setActive(msg);
    setTake((t) => t + 1);
  }, []);

  // He greets you once the room is up.
  useEffect(() => {
    const t = window.setTimeout(() => speak(GREETING), 700);
    return () => window.clearTimeout(t);
  }, [speak]);

  // Asking: he nods, considers (hand to chin, eyes up, embers surge), then answers.
  const run = useRef(0);
  const ask = useCallback(
    async (text: string) => {
      const mine = ++run.current;
      const wait = (ms: number) =>
        new Promise<boolean>((r) =>
          window.setTimeout(() => r(run.current === mine), ms),
        );
      speech.finish();
      setMessages((m) => [...m, { id: id(), role: "user", text }]);
      setActive(null);
      setThinking(true);
      avatar.current?.nod();
      setExpression("pondering");
      setThought(true);
      setMotes("surge");
      if (!(await wait(1000))) return;
      setPose("chin");
      if (!(await wait(1700))) return;
      setPose("auto");
      setFacing("right");
      setThought(false);
      setMotes(true);
      if (!(await wait(380))) return;
      setThinking(false);
      speak(replyTo(text));
    },
    [speak, speech],
  );

  // The trapdoor swap: he turns to watch the shelves change.
  const onSwap = useCallback((phase: SwapPhase) => {
    if (phase === "rumble") {
      setSwapping(true);
      setBook(null);
      avatar.current?.startle();
      setPose("profile");
      setFacing("right");
      setExpression("surprised");
    }
    if (phase === "settled") {
      setSwapping(false);
      setPose("auto");
      setExpression("neutral");
    }
  }, []);

  // Picking a book: it comes off the shelf and opens. He acknowledges it and
  // gestures toward the shelf (his right hand as you look at him is nearer).
  const pickBook = useCallback(
    (i: number, from: DOMRect) => {
      setBook(i);
      setOpened({ shelf, index: i, from });
      avatar.current?.nod();
      avatar.current?.gesture("right");
    },
    [shelf],
  );
  const closeBook = useCallback(() => {
    setOpened(null);
    setBook(null);
  }, []);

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
    // The content box: the stage's padding is the gap around the frame.
    const measure = () => {
      const pad = parseFloat(getComputedStyle(el).paddingLeft) * 2;
      setScale(fitScale(el.clientWidth - pad, el.clientHeight - pad));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const otherShelf: ShelfName =
    shelf === "repercussion" ? "lore" : "repercussion";

  return (
    <div className={`pg pg-chat-${side}`}>
      <ChatPanel
        side={side}
        expanded={expanded}
        onExpandedChange={setExpanded}
        messages={messages}
        live={live}
        thinking={thinking}
        onSend={ask}
        onSkip={speech.finish}
        suggestions={PROMPTS}
        portrait={(size) => (
          <ScholarPortrait
            expression={expression}
            viseme={speech.viseme}
            pixelScale={size === "large" ? 2 : 1}
          />
        )}
        thumbnail={PORTRAIT_STILL}
      />

      <main className="pg-main">
        <div className="pg-hud">
          <button
            type="button"
            className="pg-lever"
            disabled={swapping || !!opened}
            onClick={() => setShelf(otherShelf)}
          >
            ⇄ {SHELF_TITLES[otherShelf]}
          </button>
          <button
            type="button"
            className={devOpen ? "on" : ""}
            onClick={() => setDevOpen(!devOpen)}
            aria-expanded={devOpen}
          >
            ⚙ Controls
          </button>
        </div>

        <div className="pg-stage" ref={stage}>
          <div className="pg-frame">
            <StudyScene
              shelf={shelf}
              scale={scale}
              onSwap={onSwap}
              selectedBook={book}
              onBookClick={pickBook}
            >
              <div
                className="pg-avatar"
                style={{
                  left: (SCHOLAR_SPOT.x - STAGE_W / 2) * scale,
                  top: (SCHOLAR_SPOT.floorY - STAGE_FLOOR_Y) * scale,
                }}
              >
                <ScholarAvatar
                  ref={avatar}
                  pose={pose}
                  facing={facing}
                  expression={expression}
                  talking={talking}
                  viseme={speech.viseme}
                  motes={motes}
                  thought={thought}
                  pixelScale={scale}
                />
              </div>
            </StudyScene>
          </div>
        </div>

        <p className="pg-book-note" aria-live="polite">
          {opened ? "" : "Click a book to open it."}
        </p>

        {opened && (
          <OpenBook
            key={`${opened.shelf}:${opened.index}`}
            binding={BINDING[opened.shelf]}
            label={bookName(opened.shelf, opened.index)}
            pages={pages.get(`${opened.shelf}:${opened.index}`)}
            onPagesChange={(p) =>
              pages.set(`${opened.shelf}:${opened.index}`, p)
            }
            from={opened.from}
            onClose={closeBook}
          />
        )}

        {devOpen && (
          <div className="pg-dev">
            <Group title="Chat side">
              <button
                type="button"
                className={side === "left" ? "on" : ""}
                onClick={() => setSide("left")}
              >
                ◧ Left
              </button>
              <button
                type="button"
                className={side === "right" ? "on" : ""}
                onClick={() => setSide("right")}
              >
                Right ◨
              </button>
            </Group>
            <Group title="Expression">
              <div className="pg-grid">
                {EXPRESSIONS.map((e) => (
                  <button
                    type="button"
                    key={e}
                    className={expression === e ? "on" : ""}
                    onClick={() => setExpression(e)}
                  >
                    {e}
                  </button>
                ))}
              </div>
            </Group>
            <Group title="Pose">
              {POSES.map((p) => (
                <button
                  type="button"
                  key={p}
                  className={pose === p ? "on" : ""}
                  onClick={() => setPose(p)}
                >
                  {p}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setFacing(facing === "right" ? "left" : "right")}
              >
                Mirror
              </button>
            </Group>
            <Group title="Embers">
              {([false, true, "surge"] satisfies Motes[]).map((m) => (
                <button
                  type="button"
                  key={String(m)}
                  className={motes === m ? "on" : ""}
                  onClick={() => setMotes(m)}
                >
                  {m === false ? "off" : m === true ? "ambient" : "surge"}
                </button>
              ))}
            </Group>
            <Group title="Gestures">
              <button
                type="button"
                onClick={() => avatar.current?.gesture("open")}
              >
                Open hands
              </button>
              <button
                type="button"
                onClick={() => avatar.current?.gesture("left")}
              >
                Left hand
              </button>
              <button
                type="button"
                onClick={() => avatar.current?.gesture("right")}
              >
                Right hand
              </button>
              <button type="button" onClick={() => avatar.current?.nod()}>
                Nod
              </button>
              <button type="button" onClick={() => avatar.current?.startle()}>
                Startle
              </button>
              <Toggle on={thought} set={setThought}>
                Thought …
              </Toggle>
              <Toggle on={talking} set={setTalking}>
                Auto-talk
              </Toggle>
            </Group>
            <Group title="Sound">
              <Toggle on={sound} set={setSound}>
                Text blips
              </Toggle>
            </Group>
            <p className="pg-hint">
              Replies are canned for the mockup. Space or a click skips the line
              he is typing.
            </p>
          </div>
        )}
      </main>
    </div>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      <div className="pg-row">{children}</div>
    </section>
  );
}

function Toggle({
  on,
  set,
  children,
}: {
  on: boolean;
  set: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={on ? "on" : ""}
      aria-pressed={on}
      onClick={() => set(!on)}
    >
      {children}
    </button>
  );
}
