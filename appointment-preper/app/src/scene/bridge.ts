// The scene API: the host's `window.scene`, or the dev stub under `vite dev`
// (no host).
import { createDevStub } from "./devStub";
import type { SceneStatus, SceneWindowApi } from "./types";

declare global {
  interface Window {
    /** chalk.js, inlined in index.html (see vite.config.ts). */
    Chalk?: {
      attach(scene?: SceneWindowApi, options?: { surface?: string }): void;
    };
  }
}

export const isDevHost = !window.scene;
export const scene: SceneWindowApi = window.scene ?? createDevStub();

// With a host, index.html attached chalk to window.scene. Under `vite dev`
// there was none then, so attach it to the stub now (before the store
// subscribes); window.__dev.chalk(svg) draws.
if (isDevHost) window.Chalk?.attach(scene, { surface: "clear" });

/** True when the user can act: live, idle, and on screen. */
export function canSend(status: SceneStatus): boolean {
  return status.mode === "live" && !status.busy && status.visible;
}
