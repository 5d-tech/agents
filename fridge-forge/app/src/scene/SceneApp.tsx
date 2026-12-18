import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  CHEF_ARTBOARD_SIZE,
  CHEF_HEIGHT_ARTBOARD_PX,
} from "../components/chef_avatar";
import { Kitchen, useChefDirector } from "../components/kitchen";
import type { KitchenCamera } from "../components/kitchen/Kitchen";
import { depthScale, REF_HEIGHT } from "../components/kitchen/stations";
import {
  GOSSIP_HOLD_MS,
  getState,
  host,
  markCookbookSeen,
  type Recipe,
  say,
  sendMessage,
  subscribe,
} from "./bridge";
import { chatterOf } from "./chatter";
import ChatBar from "./components/ChatBar";
import Cookbook from "./components/Cookbook";
import CookbookButton from "./components/CookbookButton";
import HowTo from "./components/HowTo";
import KitchenStatus from "./components/KitchenStatus";
import OrderTicket from "./components/OrderTicket";
import RecipePeek from "./components/RecipePeek";
import YouBubble from "./components/YouBubble";
import { useChefCues } from "./hooks/useChefCues";
import { requestGossip, useIdleGossip } from "./hooks/useIdleGossip";
import { lines } from "./lines";
import "./SceneApp.css";

/** Sparks drifting up the kitchen while she cooks (x %, delay s, duration s).
 * Each one is restyled every frame (Rive draws every frame), so a few. */
const EMBERS = Array.from({ length: 16 }, (_, i) => ({
  x: 2 + ((i * 59) % 96),
  delay: (i * 0.53) % 3.4,
  dur: 2.4 + ((i * 0.71) % 2),
  size: 5 + ((i * 3) % 7),
}));

/** The least time a cue or gossip line stays up once her reply starts. */
const SAY_HOLD_MS = 2500;

/** The Fridge-Forge scene: Big Mama's kitchen, her order ticket and her cookbook. */
export default function SceneApp() {
  const s = useSyncExternalStore(subscribe, getState);
  const director = useChefDirector({ start: "center" });
  const [bookOpen, setBookOpen] = useState<false | { at?: number }>(false);
  // The dish that just came out of the kitchen, peeking beside the cookbook.
  const [peek, setPeek] = useState<{ recipe: Recipe; key: number } | null>(
    null,
  );
  const stageRef = useRef<HTMLDivElement>(null);
  const bookBtnRef = useRef<HTMLButtonElement>(null);
  const cameraRef = useRef<KitchenCamera | null>(null);

  // A finished recipe flies from her hands into the cookbook.
  const fileRecipe = useCallback(
    (r: Recipe) => {
      // Once the paper has landed, the dish peeks out beside the cookbook.
      const landed = window.matchMedia?.("(prefers-reduced-motion: reduce)")
        .matches
        ? 0
        : 1300;
      setTimeout(() => setPeek({ recipe: r, key: performance.now() }), landed);
      const stage = stageRef.current;
      const btn = bookBtnRef.current;
      if (
        !stage ||
        !btn ||
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      )
        return;
      const cam = cameraRef.current;
      if (!cam) return;
      const chef = director.getSnapshot();
      const size = REF_HEIGHT * depthScale(chef.y) * cam.scale;
      // Her hands, on screen: picture px × scale, shifted by the camera.
      const from = {
        x: chef.x * cam.scale + cam.x,
        y:
          chef.y * cam.scale -
          size * (CHEF_HEIGHT_ARTBOARD_PX / CHEF_ARTBOARD_SIZE) * 0.55 +
          cam.y,
      };
      const sr = stage.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      const to = {
        x: br.left - sr.left + br.width / 2,
        y: br.top - sr.top + br.height / 2,
      };
      const paper = document.createElement("div");
      paper.className = "paper-fly";
      stage.appendChild(paper);
      const mid = { x: (from.x + to.x) / 2, y: Math.min(from.y, to.y) - 80 };
      const at = (p: { x: number; y: number }, r: number, sc: number) =>
        `translate(${p.x - 17}px, ${p.y - 21}px) rotate(${r}deg) scale(${sc})`;
      paper
        .animate(
          [
            { transform: at(from, -10, 0.3), opacity: 0 },
            { transform: at(from, -6, 1.1), opacity: 1, offset: 0.15 },
            { transform: at(mid, 160, 1), offset: 0.6 },
            { transform: at(to, 340, 0.4), opacity: 0.6 },
          ],
          { duration: 1300, easing: "cubic-bezier(.45,.05,.4,1)" },
        )
        .finished.finally(() => paper.remove());
    },
    [director],
  );

  useChefCues(director, fileRecipe);

  // Remember when the person (not her gossip) last did something.
  const [lastHumanAt, setLastHumanAt] = useState(() => performance.now());
  const prevSpeaking = useRef(false);
  useEffect(() => {
    if (s.speaking && !prevSpeaking.current && !s.gossiping)
      setLastHumanAt(performance.now());
    prevSpeaking.current = s.speaking;
  }, [s.speaking, s.gossiping]);
  useIdleGossip({ paused: !!bookOpen, lastHumanAt });

  // Who gets the speech bubble. Recipe progress never does: it lives in the
  // status pill. Between her reply and a cue/gossip line:
  //  - a line that arrives while her reply is already coming is skipped, so
  //    her answer is never cut off;
  //  - a line that came first keeps the bubble for at least a short read
  //    (HOLD), then her reply takes over as a fresh bubble.
  const [expiredCueAt, setExpiredCueAt] = useState<number | null>(null);
  const [heldCueAt, setHeldCueAt] = useState<number | null>(null);
  useEffect(() => {
    if (!s.cue) return;
    const { at, ms, kind } = s.cue;
    const hold = setTimeout(
      () => setHeldCueAt(at),
      kind === "gossip" ? GOSSIP_HOLD_MS : SAY_HOLD_MS,
    );
    const end = setTimeout(() => setExpiredCueAt(at), ms);
    return () => {
      clearTimeout(hold);
      clearTimeout(end);
    };
  }, [s.cue]);
  const chat = chatterOf(s.note);
  const replyText = chat.text;
  const cueLive = !!s.cue && s.cue.at !== expiredCueAt;
  const cueWins =
    cueLive &&
    (!replyText ||
      (s.replyAt !== null && s.replyAt > s.cue!.at && heldCueAt !== s.cue!.at));
  let speech: {
    text: string;
    streaming: boolean;
    variant: "say" | "gossip";
    id: string;
  } | null = null;
  if (cueWins)
    speech = {
      text: s.cue!.text,
      streaming: false,
      variant: s.cue!.kind,
      id: `cue-${s.cue!.at}`,
    };
  else if (replyText) {
    const tail =
      chat.trimmed && s.cookbook.length && !s.speaking
        ? `\n\n*${lines.moreInBook()}*`
        : "";
    speech = {
      text: replyText + tail,
      streaming: s.speaking,
      variant: "say",
      id: `reply-${s.turnSeq}`,
    };
  }

  // A long cooking turn with nothing to say yet? She fills the quiet with a
  // bit of (fictional, free) kitchen gossip, but only in gaps: real gossip
  // from the harness's fast lane, when it is flowing, comes first.
  const waitingQuietly = s.speaking && !s.gossiping && !replyText;
  useEffect(() => {
    if (!waitingQuietly) return;
    let t: ReturnType<typeof setTimeout>;
    const next = (ms: number) => {
      t = setTimeout(() => {
        const cue = getState().cue;
        // Only in a real lull: a good gap after the last line.
        if (!cue || performance.now() - cue.at > cue.ms + 6000)
          say(lines.whileCooking(), 7000, "gossip");
        next(5000);
      }, ms);
    };
    next(12000);
    return () => clearTimeout(t);
  }, [waitingQuietly]);

  // She moves her mouth while she has something to say.
  const talking = !!speech && (speech.streaming || cueWins);
  useEffect(() => director.setTalking(talking), [director, talking]);

  const openBook = (at?: number) => {
    setBookOpen({ at });
    setPeek(null);
    markCookbookSeen();
  };
  const closePeek = useCallback(() => setPeek(null), []);
  const canChat = !!host && s.mode === "live" && s.visible;
  const canGossip = canChat && !s.busy && !s.speaking;
  // The scene's chat box: ready when the host can start a turn (always, in
  // the playground, which has no host).
  const chatReady = host ? canChat : true;
  const chatBusy = s.busy || s.speaking;
  // A recipe is on the go: the whole kitchen shows it.
  const cooking = s.phase === "thinking" || s.phase === "cooking";

  // The welcome card: shown until the person sends their first message (or
  // closes it), and any time from the ❓ button.
  const [helpDismissed, setHelpDismissed] = useState(false);
  const [helpForced, setHelpForced] = useState(false);
  const helpOpen =
    helpForced ||
    (!helpDismissed && s.messagesSent === 0 && s.mode !== "replay");
  const closeHelp = () => {
    setHelpForced(false);
    setHelpDismissed(true);
  };
  const tryExample =
    chatReady && !chatBusy
      ? (text: string) => void sendMessage(text).then((e) => !e && closeHelp())
      : undefined;

  return (
    <div className={`ff ${cooking ? "ff--cooking" : ""}`}>
      <div ref={stageRef} className="ff__stage">
        <Kitchen
          director={director}
          speech={speech}
          fit="cover"
          busy={cooking}
          cameraRef={cameraRef}
        />
        {cooking && (
          <div className="ff__busy" aria-hidden>
            {EMBERS.map((e, i) => (
              <i
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list that never reorders
                key={i}
                style={{
                  left: `${e.x}%`,
                  width: e.size,
                  height: e.size,
                  animationDelay: `${e.delay}s`,
                  animationDuration: `${e.dur}s`,
                }}
              />
            ))}
          </div>
        )}
        {s.order && <OrderTicket order={s.order} />}
        {/* The peek says it better once the dish is out. */}
        {!peek && (
          <KitchenStatus
            phase={s.phase}
            phaseAt={s.phaseAt}
            dishName={s.cookbook.at(-1)?.name}
          />
        )}
        {host && (
          <div className="ff__tools">
            <button
              type="button"
              className="ff__pill"
              disabled={!canChat}
              onClick={() => host?.minimize().catch(() => {})}
            >
              Show chat
            </button>
            <button
              type="button"
              className="ff__pill ff__pill--gossip"
              disabled={!canGossip}
              onClick={() => requestGossip("asked")}
              title="Ask Big Mama for the latest gossip"
            >
              ☕ Gossip?
            </button>
          </div>
        )}
        <button
          type="button"
          className="ff__help"
          onClick={() => setHelpForced(true)}
          aria-label="How Big Mama’s kitchen works"
          title="How it works"
        >
          ?
        </button>
        <YouBubble you={s.you} />
        {helpOpen && <HowTo onClose={closeHelp} onTry={tryExample} />}
        {peek && (
          <>
            <div key={`ding-${peek.key}`} className="ff__ding" aria-hidden />
            <RecipePeek
              key={peek.key}
              recipe={peek.recipe}
              onOpen={() =>
                openBook(
                  Math.max(
                    0,
                    s.cookbook.findIndex((r) => r.id === peek.recipe.id),
                  ),
                )
              }
              onDone={closePeek}
            />
          </>
        )}
        <CookbookButton
          ref={bookBtnRef}
          count={s.cookbook.length}
          unseen={s.unseen}
          onOpen={() => openBook()}
        />
      </div>
      <ChatBar ready={chatReady} busy={chatBusy} />
      {bookOpen && (
        <Cookbook
          recipes={s.cookbook}
          startAt={bookOpen.at}
          onClose={() => setBookOpen(false)}
        />
      )}
    </div>
  );
}
