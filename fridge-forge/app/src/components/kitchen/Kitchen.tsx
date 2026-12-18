import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import kitchenUrl from "../../assets/Kitchen.webp";
import type { ChefAvatarHandle } from "../chef_avatar";
import {
  CHEF_ARTBOARD_SIZE,
  CHEF_HEIGHT_ARTBOARD_PX,
  ChefAvatar,
} from "../chef_avatar";
import { SpeechBubble } from "../speech_bubble";
import DebugOverlay from "./DebugOverlay";
import FireGlow from "./FireGlow";
import { depthScale, REF_HEIGHT, SCENE_HEIGHT, SCENE_WIDTH } from "./stations";
import { type ChefDirector, useChefState } from "./useChefDirector";
import "./Kitchen.css";

/** Where the kitchen picture sits in the box: image px × scale, shifted by
 * the camera (x, y), all in screen px. */
export type KitchenCamera = { scale: number; x: number; y: number };

interface KitchenProps {
  director: ChefDirector;
  /**
   * `width` (default): the whole picture, scaled to the box's width.
   * `cover`: the picture fills the box (width and height), cropping its
   * edges, and a camera pans to follow her. Bigger, with no empty bars;
   * the box must have a height.
   */
  fit?: "width" | "cover";
  /** Draw the floor polygon, stations and feet anchor on top. */
  debug?: boolean;
  /** She's cooking: the fire roars and the pots steam. */
  busy?: boolean;
  /** What she is saying: a markdown speech bubble that floats above her head. */
  speech?: {
    text: string;
    streaming: boolean;
    variant?: "say" | "gossip";
    id?: string | number;
  } | null;
  /** Kept up to date with the camera, for things drawn over the kitchen. */
  cameraRef?: React.RefObject<KitchenCamera | null>;
}

/** The depth her box is drawn at; other depths scale it (1.2: about the
 * front of the island, where she spends most of her time). */
const CHEF_BOX_DEPTH = 1.2;
/** Never blow the picture up past this (it is 1905 px wide). */
const MAX_COVER_SCALE = 1.35;
/** The middle of where she works (sink, hearth, table), in picture px:
 * what the camera frames when it can. */
const FOCUS_X = 760;
/** The camera stays put while she is inside this middle part of the view,
 * so you can see her dash about; near the edges it slides to keep her in. */
const SAFE_LEFT = 0.16;
const SAFE_RIGHT = 0.84;

/**
 * The illustrated kitchen. Positions are kept in source-image px and
 * converted here with the live scale (and, in `cover` mode, the camera), so
 * everything stays put at any size.
 */
export default function Kitchen({
  director,
  fit = "width",
  debug = false,
  busy = false,
  speech = null,
  cameraRef,
}: KitchenProps) {
  // Her position changes every frame while she walks: this component is
  // the only one that re-renders with it.
  const state = useChefState(director);
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const attachAvatar = useCallback(
    (h: ChefAvatarHandle | null) => director.attachAvatar(h),
    [director],
  );

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) =>
      setBox({ w: entry.contentRect.width, h: entry.contentRect.height }),
    );
    ro.observe(el);
    const r = el.getBoundingClientRect();
    setBox({ w: r.width, h: r.height });
    return () => ro.disconnect();
  }, []);

  const cover = fit === "cover";
  // Screen px per image px. Cover: big enough to fill the box both ways.
  const scale = cover
    ? Math.min(
        MAX_COVER_SCALE,
        Math.max(box.w / SCENE_WIDTH, box.h / SCENE_HEIGHT),
      )
    : box.w / SCENE_WIDTH;
  const worldW = SCENE_WIDTH * scale;
  const worldH = SCENE_HEIGHT * scale;
  // The camera: frame the cooking area, and only slide when she nears the
  // edge of the view; never past the picture's edges. Keep the floor in
  // view (crop the ceiling first).
  const camX = cover ? frameX(box.w, worldW, scale, state.x) : 0;
  const camY = cover ? Math.min(0, box.h - worldH) : 0;
  useEffect(() => {
    if (cameraRef) cameraRef.current = { scale, x: camX, y: camY };
  });

  // Her square artboard box, feet anchored at its bottom-centre on (x, y).
  // The box keeps one size (CHEF_BOX_DEPTH) and is moved and scaled with a
  // transform, so walking never lays the page out again and Rive never
  // resizes its canvas: both happened every frame she moved.
  const size = REF_HEIGHT * depthScale(state.y) * scale;
  const boxSize = REF_HEIGHT * CHEF_BOX_DEPTH * scale;
  const chefStyle: React.CSSProperties = {
    width: boxSize,
    height: boxSize,
    transform: `translate(${state.x * scale - boxSize / 2}px, ${
      state.y * scale - boxSize
    }px) scale(${depthScale(state.y) / CHEF_BOX_DEPTH})`,
    // Later occluders (the island's front, say) can slot in by their own y.
    zIndex: Math.round(state.y),
  };
  // The top of her toque: the artboard box has head-room above her.
  const headY =
    state.y * scale - size * (CHEF_HEIGHT_ARTBOARD_PX / CHEF_ARTBOARD_SIZE);
  const ready = box.w > 0;

  return (
    <div
      ref={boxRef}
      className={`kitchen ${cover ? "kitchen--cover" : ""} ${busy ? "kitchen--busy" : ""}`}
      style={
        cover ? undefined : { aspectRatio: `${SCENE_WIDTH} / ${SCENE_HEIGHT}` }
      }
    >
      <div
        className="kitchen__world"
        style={{
          width: worldW,
          height: worldH,
          transform: `translate(${camX}px, ${camY}px)`,
        }}
      >
        <img
          className="kitchen__bg"
          src={kitchenUrl}
          alt="A warm Tuscan kitchen with a hearth, an island and copper pots"
          draggable={false}
        />
        {/* While she cooks the room dims and warms, with a pool of light
            following her, so the whole kitchen reads as busy. The pool is
            the middle of a layer twice the view's size, moved with a
            transform: it follows her without being painted again. */}
        {ready && (
          <div
            className="kitchen__heat"
            aria-hidden
            style={{
              width: box.w * 2,
              height: box.h * 2,
              transform: `translate(${state.x * scale - box.w}px, ${
                (state.y - REF_HEIGHT * depthScale(state.y) * 0.45) * scale -
                box.h
              }px)`,
              "--hr": `${Math.max(box.w, box.h) * 0.36}px`,
            }}
          />
        )}
        {/* After the heat, so the fire still blazes through the gloom. */}
        {ready && <FireGlow scale={scale} roaring={busy} />}
        {ready && (
          <div className="kitchen__chef" style={chefStyle}>
            <ChefAvatar
              ref={attachAvatar}
              isWalking={state.isWalking}
              isTalking={state.isTalking}
              isRushing={state.isRushing}
              activity={state.activity}
              facing={state.facing}
              onOneShotDone={director.notifyOneShotDone}
            />
          </div>
        )}
        {speech && ready && (
          <SpeechBubble
            text={speech.text}
            streaming={speech.streaming}
            variant={speech.variant}
            utteranceId={speech.id}
            anchorX={state.x * scale}
            anchorY={headY}
            // The part of the picture on screen, so the bubble stays visible.
            boundsLeft={-camX}
            boundsWidth={box.w}
            boundsTop={-camY}
          />
        )}
        {debug && ready && <DebugOverlay scale={scale} state={state} />}
      </div>
    </div>
  );
}

/** Horizontal camera offset (screen px) for her at picture x `herX`. */
function frameX(boxW: number, worldW: number, scale: number, herX: number) {
  let x = boxW / 2 - FOCUS_X * scale;
  const onScreen = herX * scale + x;
  if (onScreen < boxW * SAFE_LEFT) x += boxW * SAFE_LEFT - onScreen;
  if (onScreen > boxW * SAFE_RIGHT) x -= onScreen - boxW * SAFE_RIGHT;
  return clamp(x, Math.min(0, boxW - worldW), 0);
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}
