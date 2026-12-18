// three.js and the addons creations may use, as one global: `THREE`.
// scripts/build-stage.ts bundles this file to one IIFE and inlines it into
// dist/stage.html, so nothing loads from a CDN.

import * as core from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { Line2 } from "three/addons/lines/Line2.js";
import { LineGeometry } from "three/addons/lines/LineGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { SimplexNoise } from "three/addons/math/SimplexNoise.js";
import { BokehPass } from "three/addons/postprocessing/BokehPass.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import {
  CSS2DObject,
  CSS2DRenderer,
} from "three/addons/renderers/CSS2DRenderer.js";
import * as BufferGeometryUtils from "three/addons/utils/BufferGeometryUtils.js";

window.THREE = {
  ...core,
  RoomEnvironment,
  RoundedBoxGeometry,
  Line2,
  LineGeometry,
  LineMaterial,
  SimplexNoise,
  BokehPass,
  EffectComposer,
  OutputPass,
  RenderPass,
  ShaderPass,
  UnrealBloomPass,
  CSS2DObject,
  CSS2DRenderer,
  BufferGeometryUtils,
};
