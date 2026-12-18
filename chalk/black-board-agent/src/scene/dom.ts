// The page the scene runs in: what the host and the dev scripts put on
// `window`, and typed lookups of the page's own elements.

import type { Animator } from "@agency/chalk/canvas/board";
import type { SceneWindowApi } from "@portal-protocol/core/v1";
import type { LogEvent } from "../board/state.ts";

declare global {
  interface Window {
    /** Defined by the host's bootstrap; absent when the page is opened as a file. */
    scene?: SceneWindowApi;
    /** Dev mode: plays recorded board events (dev/eval.ts). */
    __events?: (events: LogEvent[], live?: boolean) => void;
    /** Dev mode: the animator, to read busy and paused (dev/live-check.ts). */
    __animator?: Animator;
  }
}

/** The element matching `selector` under `root`, which must be a `type`. */
export function find<T extends Element>(
  root: ParentNode,
  selector: string,
  type: { new (): T; prototype: T },
): T {
  const found = root.querySelector(selector);
  if (!(found instanceof type))
    throw new Error(`the page has no ${type.name} ${selector}`);
  return found;
}

/** The page element with this id, which must be an HTMLElement. */
export function byId(id: string): HTMLElement {
  return find(document, `#${id}`, HTMLElement);
}
