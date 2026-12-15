// `window.Chalk`: a chalk board any scene can call up. The entry of
// `chalk.js` (scripts/build-embed.ts). One board per page; it is shown in the
// overlay over the page, or in an element the scene gives it with `mount`.
//
//   <script src="chalk.js"></script>
//   <script>Chalk.attach(scene);</script>      in <head>, before the app
//
// From then on the agent draws with update_scene("chalk", { svg, open?, at?,
// surface? }). On a clear surface the overlay is the whole page, frameless,
// and the agent can pin marks to the page's elements.

import { matchCommand } from "../commands.ts";
import type { SurfaceName } from "../surface.ts";
import { type AttachOptions, type SceneLike, wire } from "./attach.ts";
import { type BoardOptions, ChalkBoard } from "./board.ts";
import {
  Overlay,
  type OverlayAt,
  type OverlaySize,
  type OverlayView,
} from "./overlay.ts";

export const VERSION = "0.1.0";

export interface View extends OverlayView {
  /** The board is in an element of the scene (`mount`), not the overlay. */
  mounted: boolean;
  /** What it draws on. */
  surface: SurfaceName;
}

let board: ChalkBoard | undefined;
let overlay: Overlay | undefined;
let mountedIn: HTMLElement | undefined;
let attached = false;
/** attach({ overlay: false }): the scene shows the board itself. */
let overlayAllowed = true;
const viewListeners = new Set<(view: View) => void>();

function theBoard(options?: BoardOptions): ChalkBoard {
  board ??= new ChalkBoard(options);
  return board;
}

function theOverlay(): Overlay {
  if (!overlay) {
    overlay = new Overlay();
    overlay.onView = () => emitView();
    overlay.setClear(theBoard().surface === "clear");
  }
  return overlay;
}

function view(): View {
  const v = overlay?.view ?? { open: false, size: "small" as const };
  const surface = theBoard().surface;
  return mountedIn
    ? {
        open: board?.host.isConnected ?? false,
        size: v.size,
        mounted: true,
        surface,
      }
    : { ...v, mounted: false, surface };
}

/** What the board draws on: black, green, white, or clear (over the page). */
function setSurface(name: SurfaceName): void {
  const b = theBoard();
  if (b.surface === name) return;
  b.setSurface(name);
  overlay?.setClear(name === "clear");
  emitView();
}

function emitView(): void {
  const v = view();
  for (const fn of viewListeners) fn(v);
}

/** The board is where the person can see it. */
function inView(): boolean {
  const v = view();
  return v.open;
}

/** Opens the overlay with the board in it (at `size`, or the last size). */
function open(size?: OverlaySize): ChalkBoard {
  const b = theBoard();
  if (mountedIn || !overlayAllowed) return b;
  const o = theOverlay();
  o.hold(b.host);
  o.open(size);
  b.track();
  return b;
}

function close(): void {
  if (!mountedIn) overlay?.close();
}

/** Shows the board in `element` (sized by the scene's CSS) instead of the overlay. */
function mount(element: HTMLElement, options?: BoardOptions): ChalkBoard {
  const b = theBoard(options);
  if (options?.surface) setSurface(options.surface);
  overlay?.close();
  mountedIn = element;
  element.append(b.host);
  b.track();
  emitView();
  return b;
}

/** Takes the board out of its element; it goes back to the (closed) overlay. */
function unmount(): void {
  if (!mountedIn || !board) return;
  mountedIn = undefined;
  theOverlay().hold(board.host);
  emitView();
}

/** Wires a scene to the board. Call it in a plain script in <head>, before the
 * app's own scripts, so it sees the replay. `scene` defaults to window.scene. */
function attach(
  scene?: SceneLike,
  options: AttachOptions & BoardOptions = {},
): ChalkBoard {
  const b = theBoard();
  if (options.pace !== undefined) b.setPace(options.pace);
  if (options.surface) setSurface(options.surface);
  const source = scene ?? globalThis.scene;
  if (attached || !source) return b;
  attached = true;
  if (options.overlay === false) overlayAllowed = false;
  wire(
    source,
    {
      chalk(data, replay, turnId) {
        if (data.surface) setSurface(data.surface);
        if (data.at) theOverlay().setAt(data.at);
        if (data.open === "closed") close();
        else if (data.open) open(data.open);
        if (data.svg === undefined) return;
        const result = b.draw(data.svg, {
          instant: replay,
          fix: data.fix,
          turnId,
        });
        // A drawing brings the board back, at its last size, unless the agent
        // put it away in the same event.
        if (result.changed && data.open !== "closed" && !inView()) open();
      },
      thinking(on) {
        b.thinking(on);
      },
      command(text, replay) {
        const controls = inView() ? matchCommand(text) : undefined;
        if (!controls) return false;
        b.controls(controls, undefined, replay);
        return true;
      },
    },
    options,
  );
  return b;
}

/** Calls `fn` whenever the board opens, closes, resizes or moves. */
function onView(fn: (view: View) => void): () => void {
  viewListeners.add(fn);
  return () => viewListeners.delete(fn);
}

const api = {
  version: VERSION,
  attach,
  open,
  close,
  mount,
  unmount,
  onView,
  setSurface,
  /** Where the overlay sits when small. */
  setAt(at: OverlayAt): void {
    theOverlay().setAt(at);
  },
  get view(): View {
    return view();
  },
  /** The page's board (created on first use). */
  get board(): ChalkBoard {
    return theBoard();
  },
};

/** The `window.Chalk` API. */
export type ChalkApi = typeof api;
export { api as Chalk };

globalThis.Chalk = api;

declare global {
  /** The host's scene API, when the page runs as a scene. */
  var scene: SceneLike | undefined;
  /** chalk.js: the page's board (src/embed/index.ts). */
  var Chalk: ChalkApi;
}
