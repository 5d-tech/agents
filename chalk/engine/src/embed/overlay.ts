// The overlay: a layer over the scene's page that holds the board at one of
// three sizes. It lives in its own root on document.body, outside the app's
// tree, so the app's rendering never touches it. When small it covers only its
// frame, so the rest of the page stays usable.

import { COMMAND_HELP } from "../commands.ts";
import { important, OVERLAY_CSS } from "./styles.ts";

export type OverlaySize = "small" | "large" | "full";
export type OverlayAt = "right" | "left" | "center";

export interface OverlayView {
  open: boolean;
  size: OverlaySize;
}

const ICONS = {
  small:
    '<svg viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><rect x="8" y="8" width="5" height="4" rx=".5"/></svg>',
  large:
    '<svg viewBox="0 0 16 16"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5"/><rect x="3.5" y="4.5" width="9" height="7" rx=".5"/></svg>',
  full: '<svg viewBox="0 0 16 16"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>',
  close: '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
} satisfies Record<OverlaySize | "close", string>;

const LABELS = {
  small: "Small board",
  large: "Large board",
  full: "Full-page board",
} satisfies Record<OverlaySize, string>;

export class Overlay {
  readonly element: HTMLElement;
  readonly #layer: HTMLElement;
  readonly #body: HTMLElement;
  readonly #info: HTMLElement;
  readonly #sizeButtons = new Map<OverlaySize, HTMLButtonElement>();
  #open = false;
  #size: OverlaySize = "small";
  /** A clear surface: the board covers the page, frameless, and lets clicks through. */
  #clear = false;
  /** Where focus was before it entered the overlay, to give it back on close. */
  #returnFocus: Element | null = null;
  /** Called when the person or the agent opens, closes or resizes it. */
  onView?: (view: OverlayView) => void;

  constructor(title = "Board") {
    this.element = document.createElement("chalk-overlay");
    // Out of the page's flow: a body that is a grid or a flex box must not
    // gain an item. Only the frame inside takes pointer events.
    this.element.style.cssText = important({
      all: "initial",
      display: "block",
      position: "fixed",
      top: "0",
      left: "0",
      width: "0",
      height: "0",
      "z-index": "2147483000",
      "pointer-events": "none",
    });
    const root = this.element.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = OVERLAY_CSS;
    this.#layer = document.createElement("div");
    this.#layer.className = "layer";
    this.#layer.hidden = true;
    this.#layer.dataset.size = this.#size;
    this.#layer.dataset.at = "right";

    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    backdrop.addEventListener("click", () => this.setSize("small"));

    const frame = document.createElement("section");
    frame.className = "frame";
    frame.setAttribute("role", "region");
    frame.setAttribute("aria-label", title);

    const bar = document.createElement("div");
    bar.className = "bar";
    const name = document.createElement("span");
    name.className = "title";
    name.textContent = title;
    bar.append(name);
    for (const size of ["small", "large", "full"] as const) {
      const b = this.#button(ICONS[size], LABELS[size], () =>
        this.setSize(size),
      );
      b.classList.add(`size-${size}`);
      this.#sizeButtons.set(size, b);
      bar.append(b);
    }
    const infoButton = this.#button("i", "Instant commands", () => {
      this.#info.hidden = !this.#info.hidden;
    });
    infoButton.classList.add("info-btn");
    bar.append(infoButton);
    bar.append(this.#button(ICONS.close, "Close board", () => this.close()));

    this.#body = document.createElement("div");
    this.#body.className = "body";
    this.#info = document.createElement("div");
    this.#info.className = "info";
    this.#info.hidden = true;
    this.#info.innerHTML = `<b>Instant commands</b><p>Type these in the chat while it draws. They act right away, even mid-stroke:</p><dl>${COMMAND_HELP.map(
      ([phrase, what]) => `<dt>${phrase}</dt><dd>${what}</dd>`,
    ).join("")}</dl>`;

    frame.append(bar, this.#body, this.#info);
    // On a clear surface the frame is the whole page and lets every click
    // through; this is the person's one way to put the marks away.
    const hide = this.#button(ICONS.close, "Hide the marks", () =>
      this.close(),
    );
    hide.classList.add("hide");
    this.#layer.append(backdrop, frame, hide);
    root.append(style, this.#layer);

    frame.addEventListener("focusin", (e) => {
      const from = e.relatedTarget;
      if (
        !this.#returnFocus &&
        from instanceof Element &&
        !frame.contains(from)
      )
        this.#returnFocus = from;
    });
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !this.#open) return;
      const inside = e.composedPath().includes(frame);
      // A clear surface never takes Escape from the page.
      if (inside || (this.#size !== "small" && !this.#clear)) {
        e.stopPropagation();
        this.close();
      }
    });
    this.#update();
  }

  #button(
    content: string,
    label: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.title = label;
    b.setAttribute("aria-label", label);
    b.innerHTML = content;
    b.addEventListener("click", onClick);
    return b;
  }

  get view(): OverlayView {
    return { open: this.#open, size: this.#size };
  }

  /** Puts the board's element inside the overlay. */
  hold(boardHost: HTMLElement): void {
    if (boardHost.parentNode !== this.#body) this.#body.append(boardHost);
  }

  holds(boardHost: HTMLElement): boolean {
    return boardHost.parentNode === this.#body;
  }

  /** Opens it (at `size`, or the last size). Adds it to the page if needed. */
  open(size?: OverlaySize): void {
    if (!this.element.isConnected) document.body.append(this.element);
    const changed = !this.#open || (size !== undefined && size !== this.#size);
    this.#open = true;
    if (size) this.#size = size;
    this.#update();
    if (changed) this.onView?.(this.view);
  }

  setSize(size: OverlaySize): void {
    this.open(size);
  }

  setAt(at: OverlayAt): void {
    this.#layer.dataset.at = at;
  }

  /** The board on it is clear: show it over the whole page, with no frame. */
  setClear(on: boolean): void {
    this.#clear = on;
    this.#layer.classList.toggle("clear", on);
  }

  /** Hides it; the drawing stays and comes back on the next open. */
  close(): void {
    if (!this.#open) return;
    const active = this.element.shadowRoot?.activeElement;
    this.#open = false;
    this.#info.hidden = true;
    this.#update();
    if (active && this.#returnFocus instanceof HTMLElement)
      this.#returnFocus.focus();
    this.#returnFocus = null;
    this.onView?.(this.view);
  }

  #update(): void {
    this.#layer.hidden = !this.#open;
    this.#layer.dataset.size = this.#size;
    for (const [size, b] of this.#sizeButtons)
      b.setAttribute("aria-pressed", String(size === this.#size));
  }

  remove(): void {
    this.element.remove();
  }
}
