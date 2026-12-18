// three.js for canvas scripts, with OrbitControls, as `morphy.use("three")`.
// Built into dist/libraries/three.js and sent to a conversation the first
// time one of its scripts asks for it.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";

import { LIBRARY_LOADED } from "../src/scripts.ts";

window.dispatchEvent(
  new CustomEvent(LIBRARY_LOADED, {
    detail: { name: "three", library: { ...THREE, OrbitControls } },
  }),
);
