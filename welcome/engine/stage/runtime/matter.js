// Matter.js, 2D rigid-body physics, as one global: `Matter`. The chat
// component uses it to let its bubbles fall into a heap (chat.tumble).
// engine/build/build-stage.ts bundles this file into the scene, so nothing
// loads from a CDN.

import Matter from "matter-js";

window.Matter = Matter;
