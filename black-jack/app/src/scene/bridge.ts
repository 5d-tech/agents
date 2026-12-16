// The scene API. In a scene host, the trusted bootstrap (protocols SDK,
// SCENE_BOOTSTRAP_SOURCE) defines `window.scene` before this app runs. Under
// `vite dev` there is no host, so a local stub runs the real table reducer in
// the page (see devStub.ts) and the UI can be iterated without an agent.

import type { SceneWindowApi } from "@portal-protocol/core/v1";

declare global {
  interface Window {
    scene?: SceneWindowApi;
  }
}

let api: SceneWindowApi | undefined = window.scene;

if (!api && import.meta.env.DEV) {
  const { createDevStub } = await import("./devStub");
  api = createDevStub();
}

if (!api)
  throw new Error("This page runs as a Portal scene: window.scene is missing.");

export const scene: SceneWindowApi = api;
