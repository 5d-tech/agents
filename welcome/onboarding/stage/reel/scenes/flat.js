// What the flat flashes share (the paint, the chalkboard, the score): one
// shader over the whole frame, in a world of CSS px, as the poster's. The
// blob sits in that world at a point on the screen.
import * as THREE from "three";
import { canvas2d, clamp } from "../kit.js";

/** Value noise, fbm, and a segment's distance, for the flashes' shaders. */
export const NOISE = /* glsl */ `
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; } return s; }
// a line segment's distance
float seg(vec2 p, vec2 a, vec2 b) { vec2 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h); }
`;

/** The uniforms every flat flash has, and the noise. */
export const HEAD = /* glsl */ `
uniform vec2 uRes; // CSS px
uniform float uDpr, uTime;
${NOISE}
`;

const VERT = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.9999, 1.0); }`;

/** A scene of one full-frame shader, its camera looking at a world of CSS
 * px (x right, y down the screen as -y). `uniforms` join the shared ones. */
export function flatStage(R, frag, uniforms = {}) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, R.W / R.H, 1, 20000);
  const U = {
    uRes: { value: new THREE.Vector2(R.W, R.H) },
    uDpr: { value: R.dpr },
    uTime: { value: 0 },
    ...uniforms,
  };
  const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: U,
      vertexShader: VERT,
      fragmentShader: frag,
      depthTest: false,
      depthWrite: false,
    }),
  );
  quad.frustumCulled = false;
  quad.renderOrder = -10;
  scene.add(quad);
  const resize = (w, h, R) => {
    camera.aspect = w / h;
    camera.position.set(
      w / 2,
      -h / 2,
      h / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)),
    );
    camera.lookAt(w / 2, -h / 2, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    U.uRes.value.set(w, h);
    U.uDpr.value = R.dpr;
  };
  resize(R.W, R.H, R);
  return { scene, camera, U, resize };
}

/** The blob for a flat flash: at a spot ({x, y}, 0..1 of the screen), `r`
 * px. */
export function blobAt(R, spot, hue, r = 34) {
  const B = R.blob;
  B.group.position.set(spot.x * R.W, -spot.y * R.H, r);
  B.radius = r;
  B.hue = hue;
  B.sun = 0;
  B.ink = 0;
  B.drop = 0;
  B.ringOn = 0;
  B.form = "blob";
  return B;
}

/** A canvas over the frame for marks that appear over time, read by a
 * flash's shader: each pixel's time (0..1 of `len` s) in red, which ink in
 * green (0..1), how much of it in blue, over black. Sizes scale with the
 * frame's height, as if it were 800 px tall. */
export function inkCanvas(R, len) {
  const [cv, g] = canvas2d(Math.round(R.W * R.dpr), Math.round(R.H * R.dpr));
  g.scale(R.dpr, R.dpr);
  g.fillStyle = "#000";
  g.fillRect(0, 0, R.W, R.H);
  g.lineCap = "round";
  g.lineJoin = "round";
  const S = R.H / 800;
  // Where everything written is ({ what, x0, y0, x1, y1 }, CSS px), for tests:
  // it's drawn, so nothing on the page says.
  const marks = [];
  const mark = (what, x0, y0, x1, y1) => marks.push({ what, x0, y0, x1, y1 });
  const ink = (t, id) =>
    `rgb(${Math.round(clamp(t / len) * 255)},${Math.round(id * 255)},255)`;
  /** Text written left to right from t0 to t1; its width. */
  const write = (s, x0, y0, t0, t1, id, font, rot = 0) => {
    g.save();
    g.translate(x0, y0);
    g.rotate(rot);
    g.font = font;
    const m = g.measureText(s);
    const w = m.width;
    if (s) {
      // (its box as it's drawn, turned)
      const [c, n] = [Math.cos(rot), Math.sin(rot)];
      const at = [-m.actualBoundingBoxLeft, m.actualBoundingBoxRight].flatMap(
        (x) =>
          [-m.actualBoundingBoxAscent, m.actualBoundingBoxDescent].map((y) => [
            x0 + x * c - y * n,
            y0 + x * n + y * c,
          ]),
      );
      const xs = at.map((p) => p[0]),
        ys = at.map((p) => p[1]);
      mark(
        s,
        Math.min(...xs),
        Math.min(...ys),
        Math.max(...xs),
        Math.max(...ys),
      );
    }
    const gr = g.createLinearGradient(0, 0, Math.max(1, w), 0);
    gr.addColorStop(0, ink(t0, id));
    gr.addColorStop(1, ink(t1, id));
    g.fillStyle = gr;
    g.fillText(s, 0, 0);
    g.restore();
    return w;
  };
  /** A line through points, drawn along its length from t0 to t1 (`dash`
   * px on, then off). */
  const draw = (pts, t0, t1, id, w = 3.4, dash = 0) => {
    g.lineWidth = w * S;
    let total = 0;
    for (let i = 1; i < pts.length; i++)
      total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    let d = 0;
    for (let i = 1; i < pts.length; i++) {
      const l = Math.hypot(
        pts[i][0] - pts[i - 1][0],
        pts[i][1] - pts[i - 1][1],
      );
      const mid = d + l / 2;
      d += l;
      if (dash && Math.floor(mid / (dash * S)) % 2) continue;
      g.strokeStyle = ink(t0 + (t1 - t0) * (mid / total), id);
      g.beginPath();
      g.moveTo(pts[i - 1][0], pts[i - 1][1]);
      g.lineTo(pts[i][0], pts[i][1]);
      g.stroke();
    }
  };
  /** A filled shape, all at once at t. */
  const fill = (path, t, id) => {
    g.fillStyle = ink(t, id);
    g.fill(path);
  };
  const texture = () => {
    const t = new THREE.CanvasTexture(cv);
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    return t;
  };
  return { g, S, ink, write, draw, fill, texture, marks, mark };
}
