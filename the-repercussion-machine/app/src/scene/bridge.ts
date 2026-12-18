// The scene API: the host's `window.scene`, or the dev stub under `vite dev`
// (no host). The stub is left out of the production build.
import { createDevStub } from "./devStub";
import type { SceneStatus, SceneWindowApi } from "./types";

export const scene: SceneWindowApi =
  window.scene ??
  (import.meta.env.DEV ? createDevStub() : createDetachedScene());

// index.html attaches the chalk board to the host's scene. Under `vite dev`
// there was none yet, so attach it to the stub, which replays its log to a
// late listener.
if (import.meta.env.DEV && !window.scene) window.Chalk?.attach(scene);

/** True when the user can act: live, idle, and on screen. */
export function canSend(status: SceneStatus): boolean {
  return status.mode === "live" && !status.busy && status.visible;
}

/** Opened outside a host and outside `vite dev`: nothing ever arrives. */
function createDetachedScene(): SceneWindowApi {
  return {
    onInit: () => {},
    onEvent: () => {},
    onStatus: (fn) => fn({ mode: "readOnly", busy: false, visible: true }),
    send: () => Promise.reject(new Error("scene-not-connected")),
    minimize: () => Promise.resolve(),
  };
}
