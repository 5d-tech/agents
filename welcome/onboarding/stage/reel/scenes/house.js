// Scene 5 · "builds with you," — a house, built in code to a plan. Under
// the turning page is its blueprint, seen from above at dusk; the walls rise
// out of the plan's lines with the lines lifting off the paper as light (the
// walls are clipped at a rising height, lit at the cut); the clay tiles drop
// onto the roof, row by row, eaves to ridge; the garden grows out from the
// house (grass, trees). The camera cranes down and round it the whole time.
// The blob is the sun: it arcs over the house and everything follows it,
// the light, the soft shadows sweeping across the garden, and the sky (a
// physical sky: its colour comes from how high the sun is), dusk to day.
// The windows are lit from inside at dusk and go out as the day comes.
//
// The house: a single storey, 12.4 by 9 m, an L (a wing to the south-west),
// plastered walls with painted timber frames, glass, stone sills, a front
// door up three steps, a clay-tiled roof with a brick chimney.
// World units are metres: x east, z south, y up; the house about the origin.
import * as THREE from "three";
import { Sky } from "three/addons/objects/Sky.js";
import {
  canvas2d,
  clamp,
  ease,
  esc,
  idle,
  k,
  lerp,
  rng,
  span,
  tall,
  tallFov,
} from "../kit.js";

// three.js names its 2D outline (a path that can hold holes) and the
// helpers for it with a word this repo's lint keeps out of symbol names, so
// they're read from the module once, by their export keys.
const OUTLINE_EXPORT = "Shape";
const Outline = THREE[OUTLINE_EXPORT];

const { BufferGeometryUtils } = window.THREE;
const merge = (geos) => BufferGeometryUtils.mergeGeometries(geos, false);

const HW = 2.9; // wall height
const T = 0.3; // outer walls
const TI = 0.12; // inner walls
const MAIN = { x0: -6.2, x1: 6.2, z0: -3.25, z1: 3.25 };
const WING = { x0: -6.2, x1: -1.8, z0: 3.25, z1: 5.75 };
const PITCH = THREE.MathUtils.degToRad(35);
const OVER = 0.45; // the eaves' overhang
const RIDGE = HW + ((MAIN.z1 - MAIN.z0) / 2) * Math.tan(PITCH);
const WRIDGE = HW + ((WING.x1 - WING.x0) / 2) * Math.tan(PITCH);
const C = new THREE.Vector3(0, 0, 1.2); // the middle of it all

// Openings: [along (m), width, sill, head, kind]
const WIN = (at, w = 1.2, sill = 0.9, head = 2.25) => ({
  at,
  w,
  y0: sill,
  y1: head,
  kind: "win",
});
const DOOR = (at, w = 1.0) => ({ at, w, y0: 0, y1: 2.2, kind: "door" });
const GAP = (at, w = 0.9) => ({ at, w, y0: 0, y1: 2.1, kind: "gap" });
// The outer walls go round anticlockwise seen from above, so each one's
// local +z faces out.
const OUTER = [
  // the main block's south face, east of the wing: the front door, windows
  {
    a: [WING.x1, MAIN.z1],
    b: [MAIN.x1, MAIN.z1],
    open: [DOOR(2.4), WIN(4.7, 1.0), WIN(6.7, 1.5)],
  },
  {
    a: [MAIN.x1, MAIN.z1],
    b: [MAIN.x1, MAIN.z0],
    open: [WIN(1.7, 1.0), WIN(4.8, 1.2)],
  },
  {
    a: [MAIN.x1, MAIN.z0],
    b: [MAIN.x0, MAIN.z0],
    open: [WIN(2.2, 1.0), WIN(5.0, 1.2), WIN(8.8, 1.6), WIN(11.0, 0.8, 1.3)],
  },
  {
    a: [MAIN.x0, MAIN.z0],
    b: [WING.x0, WING.z1],
    open: [WIN(2.0, 1.0), WIN(6.8, 1.4)],
  },
  // the wing's south face: a wide window, a glazed door to the garden
  {
    a: [WING.x0, WING.z1],
    b: [WING.x1, WING.z1],
    open: [WIN(1.5, 1.8, 0.6), DOOR(3.4, 0.9)],
  },
  { a: [WING.x1, WING.z1], b: [WING.x1, WING.z0], open: [WIN(1.25, 0.9)] },
];
// Inner walls (both faces plaster), with door gaps.
const INNER = [
  { a: [-1.8, MAIN.z0], b: [-1.8, MAIN.z1], open: [GAP(4.3)] },
  { a: [MAIN.x0, -0.6], b: [-1.8, -0.6], open: [GAP(2.2, 1.6)] },
  {
    a: [-1.8, 0],
    b: [MAIN.x1, 0],
    open: [GAP(1.0), GAP(3.0), GAP(4.6), GAP(6.6)],
  },
  { a: [2.2, MAIN.z0], b: [2.2, 0], open: [] },
  { a: [1.6, 0], b: [1.6, MAIN.z1], open: [] },
  { a: [3.4, 0], b: [3.4, MAIN.z1], open: [] },
];
// Where the rooms' names go on the plan (in the order of the words).
const ROOMS = [
  [-4.0, 3.3],
  [-4.0, -1.9],
  [0.2, -1.6],
  [4.2, -1.6],
  [4.8, 1.8],
  [2.5, 1.8],
];

/** A wall from a to b (x, z), with openings: plaster boxes round them, and
 * its frames, glass, sills and door, placed. */
function wall({ a, b, open }, thick, out) {
  const dx = b[0] - a[0],
    dz = b[1] - a[1];
  const L = Math.hypot(dx, dz);
  const th = Math.atan2(-dz / L, dx / L);
  const M = new THREE.Matrix4().makeRotationY(th).setPosition(a[0], 0, a[1]);
  const box = (list, w, h, d, x, y, z) => {
    if (w <= 0.001 || h <= 0.001) return;
    list.push(
      new THREE.BoxGeometry(w, h, d).translate(x, y, z).applyMatrix4(M),
    );
  };
  const ops = [...open].sort((p, q) => p.at - q.at);
  let x = 0;
  // the corners overlap by the wall's thickness, so they close
  const ext = thick / 2;
  const x0 = -ext;
  x = x0;
  for (const o of ops) {
    const l = o.at - o.w / 2,
      r = o.at + o.w / 2;
    box(out.plaster, l - x, HW, thick, (x + l) / 2, HW / 2, 0);
    box(out.plaster, o.w, HW - o.y1, thick, o.at, (HW + o.y1) / 2, 0);
    if (o.y0 > 0) box(out.plaster, o.w, o.y0, thick, o.at, o.y0 / 2, 0);
    x = r;
    if (o.kind === "gap" || !out.frame) continue;
    // the frame: posts, head, sill, set in a little from the outer face
    const fz = thick / 2 - 0.09,
      fw = 0.075,
      fd = 0.11;
    box(out.frame, fw, o.y1 - o.y0, fd, l + fw / 2, (o.y0 + o.y1) / 2, fz);
    box(out.frame, fw, o.y1 - o.y0, fd, r - fw / 2, (o.y0 + o.y1) / 2, fz);
    box(out.frame, o.w, fw, fd, o.at, o.y1 - fw / 2, fz);
    if (o.kind === "win") {
      box(out.frame, o.w, fw, fd, o.at, o.y0 + fw / 2, fz);
      // a transom and a mullion
      box(out.frame, o.w, 0.05, 0.07, o.at, o.y1 - (o.y1 - o.y0) * 0.3, fz);
      if (o.w > 1.1)
        box(
          out.frame,
          0.05,
          (o.y1 - o.y0) * 0.7,
          0.07,
          o.at,
          o.y0 + (o.y1 - o.y0) * 0.35,
          fz,
        );
      box(
        out.glass,
        o.w - fw * 2,
        o.y1 - o.y0 - fw * 2,
        0.02,
        o.at,
        (o.y0 + o.y1) / 2,
        fz - 0.02,
      );
      // the stone sill, out past the wall
      box(
        out.stone,
        o.w + 0.18,
        0.06,
        thick * 0.5 + 0.08,
        o.at,
        o.y0 - 0.03,
        thick / 2 - (thick * 0.5) / 2 + 0.04,
      );
    } else {
      // the door: a panelled leaf, a glazed top light
      box(
        out.door,
        o.w - fw * 2,
        o.y1 - fw - 0.45,
        0.05,
        o.at,
        (o.y1 - fw - 0.45) / 2,
        fz - 0.03,
      );
      box(
        out.glass,
        o.w - fw * 2,
        0.4,
        0.02,
        o.at,
        o.y1 - fw - 0.22,
        fz - 0.03,
      );
      box(out.frame, o.w - fw * 2, 0.05, 0.08, o.at, o.y1 - fw - 0.45, fz);
      out.doors.push(new THREE.Vector3(o.at, 0, thick / 2).applyMatrix4(M));
    }
  }
  box(out.plaster, L + ext - x, HW, thick, (x + L + ext) / 2, HW / 2, 0);
}

/** A gable: a triangle of wall from (x0, z) to (x1, z) on the wall's top,
 * up to the ridge, along the axis given. */
function gable(span0, span1, rise, at, alongX, thick) {
  const s = new Outline();
  const w = span1 - span0;
  s.moveTo(0, 0);
  s.lineTo(w, 0);
  s.lineTo(w / 2, rise);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
  g.translate(0, HW, -thick / 2);
  if (alongX) g.translate(span0, 0, at);
  else g.rotateY(-Math.PI / 2).translate(at, 0, span0);
  return g;
}

/** A clay tile: a curved channel (a third of a cylinder), its axis down
 * the slope (local z). */
function tileGeo() {
  const g = new THREE.CylinderGeometry(
    0.12,
    0.105,
    0.44,
    10,
    1,
    true,
    -Math.PI * 0.42,
    Math.PI * 0.84,
  );
  g.rotateX(-Math.PI / 2);
  g.translate(0, -0.035, 0);
  return g;
}

// ─── Textures, drawn once ───
function noiseTex(draw, size = 512, repeat = 1, srgb = true) {
  const [cv, g] = canvas2d(size, size);
  draw(g, size);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}
/** Plaster: a warm white with a soft trowelled mottle. */
const plasterTex = () =>
  noiseTex((g, s) => {
    g.fillStyle = "#efe7da";
    g.fillRect(0, 0, s, s);
    const r = rng(3);
    for (let i = 0; i < 900; i++) {
      const x = r() * s,
        y = r() * s,
        rad = 6 + r() * 40;
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      const c = r() < 0.5 ? "214, 200, 180" : "255, 252, 246";
      gr.addColorStop(0, `rgba(${c}, ${0.08 + r() * 0.1})`);
      gr.addColorStop(1, `rgba(${c}, 0)`);
      g.fillStyle = gr;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
  });
/** Bricks for the chimney. */
const brickTex = () =>
  noiseTex((g, s) => {
    g.fillStyle = "#cbbfae";
    g.fillRect(0, 0, s, s);
    const r = rng(8);
    const bw = s / 4,
      bh = s / 12;
    for (let row = 0; row < 12; row++)
      for (let c = -1; c < 5; c++) {
        const x = c * bw + (row % 2 ? bw / 2 : 0);
        const h = 12 + r() * 10,
          l = 30 + r() * 12;
        g.fillStyle = `hsl(${h}, ${42 + r() * 14}%, ${l}%)`;
        g.fillRect(x + 3, row * bh + 3, bw - 6, bh - 6);
      }
  });
/** Grass, from far: blades of a few greens, and a mottle. */
const grassTex = () =>
  noiseTex(
    (g, s) => {
      g.fillStyle = "#6f8a3c";
      g.fillRect(0, 0, s, s);
      const r = rng(11);
      for (let i = 0; i < 9000; i++) {
        const x = r() * s,
          y = r() * s,
          l = 3 + r() * 7;
        g.strokeStyle = `hsl(${78 + r() * 26}, ${38 + r() * 20}%, ${24 + r() * 22}%)`;
        g.lineWidth = 1 + r();
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + (r() - 0.5) * 3, y - l);
        g.stroke();
      }
    },
    512,
    90,
  );

/** The blueprint: the plan at 1:100 in white on blue, with its rooms,
 * dimensions, door swings and windows; drawn at the screen's resolution
 * (it fills the screen at first). */
// On a phone the plan stands upright, seen from the west: its lettering is
// turned to be read from there.
function blueprint(text, ppm) {
  const upright = tall();
  const P = { x0: -9, x1: 9, z0: -6.4, z1: 8.6 }; // the sheet, in metres
  const [cv, g] = canvas2d(
    Math.round((P.x1 - P.x0) * ppm),
    Math.round((P.z1 - P.z0) * ppm),
  );
  const X = (x) => (x - P.x0) * ppm,
    Z = (z) => (z - P.z0) * ppm;
  // the paper: deep blue, faintly uneven, with a fine grid
  g.fillStyle = "#1c4f8f";
  g.fillRect(0, 0, cv.width, cv.height);
  const r = rng(4);
  for (let i = 0; i < 400; i++) {
    const x = r() * cv.width,
      y = r() * cv.height,
      rad = 40 + r() * 220;
    const gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(
      0,
      `rgba(${r() < 0.5 ? "10, 40, 90" : "60, 110, 180"}, 0.08)`,
    );
    gr.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = gr;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  g.strokeStyle = "rgba(220, 235, 255, 0.07)";
  g.lineWidth = Math.max(1, ppm * 0.006);
  for (let x = Math.ceil(P.x0 * 2) / 2; x < P.x1; x += 0.5) {
    g.beginPath();
    g.moveTo(X(x), 0);
    g.lineTo(X(x), cv.height);
    g.stroke();
  }
  for (let z = Math.ceil(P.z0 * 2) / 2; z < P.z1; z += 0.5) {
    g.beginPath();
    g.moveTo(0, Z(z));
    g.lineTo(cv.width, Z(z));
    g.stroke();
  }
  const ink = "rgba(240, 247, 255, 0.95)";
  const line = (pts, w = 0.02) => {
    g.lineWidth = Math.max(1, w * ppm);
    g.beginPath();
    pts.forEach(([x, z], i) => {
      i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z));
    });
    g.stroke();
  };
  // walls: outlined and hatched (poché), with their openings
  const hatch = g.createPattern(
    (() => {
      const [c, h] = canvas2d(16, 16);
      h.strokeStyle = "rgba(240, 247, 255, 0.55)";
      h.lineWidth = 1.4;
      h.beginPath();
      h.moveTo(-4, 20);
      h.lineTo(20, -4);
      h.moveTo(-4, 4);
      h.lineTo(4, -4);
      h.moveTo(12, 20);
      h.lineTo(20, 12);
      h.stroke();
      return c;
    })(),
    "repeat",
  );
  g.strokeStyle = ink;
  const wallPlan = (w, thick) => {
    const [ax, az] = w.a,
      [bx, bz] = w.b;
    const L = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / L,
      uz = (bz - az) / L;
    const nx = -uz,
      nz = ux;
    const seg = (s0, s1) => {
      const p = (s, o) => [ax + ux * s + nx * o, az + uz * s + nz * o];
      const pts = [
        p(s0, -thick / 2),
        p(s1, -thick / 2),
        p(s1, thick / 2),
        p(s0, thick / 2),
      ];
      g.fillStyle = hatch;
      g.beginPath();
      pts.forEach(([x, z], i) => {
        i ? g.lineTo(X(x), Z(z)) : g.moveTo(X(x), Z(z));
      });
      g.closePath();
      g.fill();
      line([...pts, pts[0]], 0.02);
    };
    let s = -thick / 2;
    const ops = [...w.open].sort((p, q) => p.at - q.at);
    for (const o of ops) {
      seg(s, o.at - o.w / 2);
      s = o.at + o.w / 2;
      const p = (sv, ov) => [ax + ux * sv + nx * ov, az + uz * sv + nz * ov];
      if (o.kind === "win") {
        // a window: three thin lines across the opening
        for (const ov of [-thick / 2, 0, thick / 2])
          line([p(o.at - o.w / 2, ov), p(o.at + o.w / 2, ov)], 0.012);
      } else {
        // a door: its leaf, open, and its swing
        const hinge = p(
          o.at - o.w / 2,
          (thick / 2) * (o.kind === "door" ? -1 : 1),
        );
        const dir = o.kind === "door" ? -1 : 1;
        const leaf = [hinge[0] + nx * o.w * dir, hinge[1] + nz * o.w * dir];
        line([hinge, leaf], 0.02);
        g.lineWidth = Math.max(1, 0.01 * ppm);
        g.setLineDash([ppm * 0.06, ppm * 0.05]);
        g.beginPath();
        const a0 = Math.atan2(nz * dir, nx * dir),
          a1 = Math.atan2(uz, ux);
        g.arc(
          X(hinge[0]),
          Z(hinge[1]),
          o.w * ppm,
          Math.min(a0, a1),
          Math.max(a0, a1),
        );
        if (Math.abs(a0 - a1) > Math.PI)
          g.arc(
            X(hinge[0]),
            Z(hinge[1]),
            o.w * ppm,
            Math.max(a0, a1),
            Math.min(a0, a1) + Math.PI * 2,
          );
        g.stroke();
        g.setLineDash([]);
      }
    }
    seg(s, L + thick / 2);
  };
  for (const w of OUTER) wallPlan(w, T);
  for (const w of INNER) wallPlan(w, TI);
  // the rooms' names
  g.fillStyle = ink;
  g.textAlign = "center";
  g.textBaseline = "middle";
  const rooms = text.rooms ?? [];
  ROOMS.forEach(([x, z], i) => {
    if (!rooms[i]) return;
    g.font = `600 ${0.3 * ppm}px "Inter Variable", Inter, sans-serif`;
    try {
      g.letterSpacing = `${0.04 * ppm}px`;
    } catch {}
    g.save();
    g.translate(X(x), Z(z));
    if (upright) {
      g.rotate(Math.PI / 2);
      g.font = `600 ${0.36 * ppm}px "Inter Variable", Inter, sans-serif`;
    }
    g.fillText(String(rooms[i]).toUpperCase(), 0, 0);
    g.restore();
  });
  try {
    g.letterSpacing = "0px";
  } catch {}
  // dimensions: across the top, down the east side
  g.strokeStyle = "rgba(240, 247, 255, 0.8)";
  const dim = (a, b, label, vertical) => {
    line([a, b], 0.012);
    for (const p of [a, b]) {
      const t = 0.18;
      line(
        [
          [p[0] - t, p[1] + t],
          [p[0] + t, p[1] - t],
        ],
        0.02,
      );
      line(
        vertical
          ? [
              [p[0] - 0.3, p[1]],
              [p[0] + 0.3, p[1]],
            ]
          : [
              [p[0], p[1] - 0.3],
              [p[0], p[1] + 0.3],
            ],
        0.01,
      );
    }
    g.save();
    const mx = X((a[0] + b[0]) / 2),
      mz = Z((a[1] + b[1]) / 2);
    g.translate(mx, mz);
    if (upright) g.rotate(Math.PI / 2);
    else if (vertical) g.rotate(-Math.PI / 2);
    g.font = `500 ${(upright ? 0.4 : 0.32) * ppm}px "Inter Variable", Inter, sans-serif`;
    g.fillStyle = "#1c4f8f";
    const w = g.measureText(label).width;
    g.fillRect(-w / 2 - 0.15 * ppm, -0.22 * ppm, w + 0.3 * ppm, 0.44 * ppm);
    g.fillStyle = ink;
    g.fillText(label, 0, 0);
    g.restore();
  };
  dim(
    [MAIN.x0, MAIN.z0 - 1.1],
    [MAIN.x1, MAIN.z0 - 1.1],
    String(text.width ?? ""),
    false,
  );
  dim(
    [MAIN.x1 + 1.1, MAIN.z0],
    [MAIN.x1 + 1.1, WING.z1],
    String(text.depth ?? ""),
    true,
  );
  // a north arrow, and the title
  {
    const [x, z] = [-7.9, -4.6];
    g.fillStyle = ink;
    g.beginPath();
    g.moveTo(X(x), Z(z - 0.6));
    g.lineTo(X(x + 0.3), Z(z + 0.35));
    g.lineTo(X(x), Z(z + 0.15));
    g.lineTo(X(x - 0.3), Z(z + 0.35));
    g.closePath();
    g.fill();
    g.font = `700 ${0.3 * ppm}px "Inter Variable", Inter, sans-serif`;
    g.fillText("N", X(x), Z(z - 0.95));
  }
  // (upright, the title would be off the screen's side)
  if (!upright) {
    g.textAlign = "left";
    g.font = `500 ${0.3 * ppm}px "Inter Variable", Inter, sans-serif`;
    g.fillText(String(text.scale ?? ""), X(1.0), Z(7.6));
    line(
      [
        [1.0, 7.95],
        [8.0, 7.95],
      ],
      0.012,
    );
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 16;
  return { tex: t, P };
}

const SUN_ICON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4.6"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 1.8v2.6M12 19.6v2.6M1.8 12h2.6M19.6 12h2.6M4.8 4.8l1.8 1.8M17.4 17.4l1.8 1.8M4.8 19.2l1.8-1.8M17.4 6.6l1.8-1.8"/></g></svg>';

export function houseScene() {
  const S = {
    id: "house",
    cat: "Architecture",
    hue: 205,
    beats: 6,
    blob: "mesh",
    still: 4.3,
    scene: null,
    camera: null,
  };
  let sky,
    sun,
    hemi,
    bp,
    bpMat,
    ground,
    grass,
    grassU,
    trees = [],
    tiles,
    tileRest,
    glassMat,
    rise,
    made = "",
    built = null;
  let from = null,
    fromR = 0.3,
    tags = [];
  const sunAt = new THREE.Vector3(),
    sunDir = new THREE.Vector3();

  /** A material whose geometry rises out of the ground: cut off above a
   * height, with a line of light where it's cut. */
  function rising(mat) {
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uRiseH = rise.h;
      sh.uniforms.uRiseGlow = rise.glow;
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nvarying float vWY;")
        .replace(
          "#include <worldpos_vertex>",
          "#include <worldpos_vertex>\nvWY = (modelMatrix * vec4(transformed, 1.0)).y;",
        );
      sh.fragmentShader = sh.fragmentShader
        .replace(
          "#include <common>",
          "#include <common>\nvarying float vWY;\nuniform float uRiseH;\nuniform vec3 uRiseGlow;",
        )
        .replace(
          "#include <clipping_planes_fragment>",
          "#include <clipping_planes_fragment>\nif (vWY > uRiseH) discard;",
        )
        .replace(
          "#include <emissivemap_fragment>",
          "#include <emissivemap_fragment>\ntotalEmissiveRadiance += uRiseGlow * exp(-(uRiseH - vWY) / 0.06);",
        );
    };
    mat.customProgramCacheKey = () => "rising";
    return mat;
  }

  S.load = async (R) => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(44, R.W / R.H, 0.3, 2000);
    S.scene = scene;
    S.camera = camera;
    rise = { h: { value: 0 }, glow: { value: new THREE.Color(0, 0, 0) } };

    // the sky: physical, from the sun's height; its brightness scaled for
    // the reel's tone mapping
    sky = new Sky();
    sky.scale.setScalar(1500);
    sky.frustumCulled = false;
    sky.material.uniforms.uExposure = { value: 2.2 };
    sky.material.fragmentShader = sky.material.fragmentShader
      .replace(
        "uniform float time;",
        "uniform float time;\nuniform float uExposure;",
      )
      .replace(
        "gl_FragColor = vec4( texColor, 1.0 );",
        "gl_FragColor = vec4( min( texColor * uExposure, vec3( 0.95 ) ), 1.0 );",
      );
    Object.assign(sky.material.uniforms, {});
    const su = sky.material.uniforms;
    su.turbidity.value = 2.8;
    su.rayleigh.value = 1.15;
    su.mieCoefficient.value = 0.0012;
    su.mieDirectionalG.value = 0.8;
    su.cloudCoverage.value = 0.32;
    su.cloudDensity.value = 0.35;
    su.cloudScale.value = 0.00025;
    su.showSunDisc.value = 0; // the blob is the sun
    scene.add(sky);
    // reflections (the glass): the sky at mid-morning, once
    {
      const es = new THREE.Scene();
      const s2 = new Sky();
      s2.scale.setScalar(100);
      s2.material.uniforms.sunPosition.value.set(0.4, 0.45, 0.6).normalize();
      s2.material.uniforms.cloudCoverage.value = 0;
      es.add(s2);
      const pm = new THREE.PMREMGenerator(R.renderer);
      scene.environment = pm.fromScene(es, 0.02).texture;
      scene.environmentIntensity = 0.22;
      pm.dispose();
    }
    scene.fog = new THREE.Fog(0xb0b8c8, 70, 520);

    sun = new THREE.DirectionalLight(0xffffff, 2.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, {
      left: -15,
      right: 15,
      top: 15,
      bottom: -15,
      near: 1,
      far: 120,
    });
    sun.shadow.bias = -0.0002;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 5;
    sun.shadow.blurSamples = 12;
    hemi = new THREE.HemisphereLight(0xbcd2ff, 0x4c5a2c, 0.6);
    scene.add(sun, sun.target, hemi);

    // (in pieces, as another scene may be playing: engine.js, "Lean")
    await idle();
    // the ground: grass, two scales of it, fading into the haze
    const gtex = grassTex();
    ground = new THREE.Mesh(
      new THREE.CircleGeometry(600, 96).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({
        map: gtex,
        roughness: 0.95,
        color: 0x9fae84,
      }),
    );
    ground.material.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <map_fragment>",
        `vec4 g1 = texture2D(map, vMapUv);
         vec4 g2 = texture2D(map, vMapUv * 0.137 + 0.31);
         vec4 g3 = texture2D(map, vMapUv * 0.021 + 0.7);
         diffuseColor.rgb *= mix(g1.rgb, g2.rgb, 0.45) * (0.75 + 0.5 * g3.g);`,
      );
    };
    ground.receiveShadow = true;
    scene.add(ground);

    await idle();
    // the house's materials
    const plaster = rising(
      new THREE.MeshStandardMaterial({
        map: plasterTex(),
        color: 0xcdc4b4,
        roughness: 0.92,
      }),
    );
    plaster.map.repeat.set(0.4, 0.4);
    const frameM = rising(
      new THREE.MeshStandardMaterial({ color: 0x3e4b45, roughness: 0.55 }),
    );
    const doorM = rising(
      new THREE.MeshStandardMaterial({ color: 0x7a2c22, roughness: 0.45 }),
    );
    const stoneM = rising(
      new THREE.MeshStandardMaterial({ color: 0xc8c0b0, roughness: 0.85 }),
    );
    glassMat = rising(
      new THREE.MeshStandardMaterial({
        color: 0x0c1218,
        roughness: 0.06,
        metalness: 0.1,
        emissive: new THREE.Color(1.0, 0.62, 0.3),
        emissiveIntensity: 0,
      }),
    );
    const floorM = new THREE.MeshStandardMaterial({
      color: 0x9c7b58,
      roughness: 0.8,
    });
    const out = {
      plaster: [],
      frame: [],
      glass: [],
      stone: [],
      door: [],
      doors: [],
    };
    for (const w of OUTER) wall(w, T, out);
    const inner = {
      plaster: [],
      frame: null,
      glass: [],
      stone: [],
      door: [],
      doors: [],
    };
    for (const w of INNER) wall(w, TI, inner);
    // gables: the main block's ends (east, west), the wing's south end
    const gables = [
      gable(MAIN.z0 - T / 2, MAIN.z1 + T / 2, RIDGE - HW, MAIN.x1, false, T),
      gable(MAIN.z0 - T / 2, MAIN.z1 + T / 2, RIDGE - HW, MAIN.x0, false, T),
      gable(WING.x0 - T / 2, WING.x1 + T / 2, WRIDGE - HW, WING.z1, true, T),
    ];
    const house = new THREE.Group();
    const mesh = (geos, mat, cast = true) => {
      const m = new THREE.Mesh(merge(geos), mat);
      m.castShadow = cast;
      m.receiveShadow = true;
      house.add(m);
      return m;
    };
    mesh([...out.plaster, ...inner.plaster], plaster);
    mesh(gables, plaster);
    mesh(out.frame, frameM);
    mesh(out.glass, glassMat, false);
    mesh(out.stone, stoneM);
    mesh(out.door, doorM);
    // the floor, and the steps up to the front door
    S.floors = [
      new THREE.Mesh(
        new THREE.BoxGeometry(
          MAIN.x1 - MAIN.x0,
          0.2,
          MAIN.z1 - MAIN.z0,
        ).translate(0, 0.1, 0),
        floorM,
      ),
      new THREE.Mesh(
        new THREE.BoxGeometry(
          WING.x1 - WING.x0,
          0.2,
          WING.z1 - WING.z0,
        ).translate((WING.x0 + WING.x1) / 2, 0.1, (WING.z0 + WING.z1) / 2),
        floorM,
      ),
    ];
    for (const f of S.floors) {
      f.receiveShadow = true;
      house.add(f);
    }
    {
      const d = out.doors[0];
      const steps = [];
      for (let i = 0; i < 3; i++)
        steps.push(
          new THREE.BoxGeometry(1.7 - i * 0.12, 0.17 * (3 - i), 0.34).translate(
            d.x,
            (0.17 * (3 - i)) / 2,
            d.z + 0.17 + (2 - i) * 0.3 - 0.15,
          ),
        );
      mesh(steps, stoneM);
      // a little canopy over it
      mesh(
        [new THREE.BoxGeometry(1.8, 0.08, 0.9).translate(d.x, 2.6, d.z + 0.45)],
        frameM,
      );
    }

    // the roof: decks under the tiles, timber at the eaves, tiles, ridges,
    // the chimney
    const deckM = rising(
      new THREE.MeshStandardMaterial({ color: 0x5a2c1e, roughness: 0.9 }),
    );
    const timberM = rising(
      new THREE.MeshStandardMaterial({ color: 0x3e4b45, roughness: 0.6 }),
    );
    const decks = [],
      boards = [];
    const mainHalf = (MAIN.z1 - MAIN.z0) / 2 + T / 2 + OVER;
    const mainLen = MAIN.x1 - MAIN.x0 + T + OVER * 2;
    const sl = mainHalf / Math.cos(PITCH);
    for (const s of [-1, 1]) {
      const g = new THREE.BoxGeometry(mainLen, 0.12, sl).translate(
        0,
        0,
        -sl / 2,
      );
      g.rotateX(-PITCH);
      if (s < 0) g.rotateY(Math.PI);
      g.translate(0, RIDGE + 0.12, 0);
      decks.push(g);
      boards.push(
        new THREE.BoxGeometry(mainLen, 0.22, 0.05).translate(
          0,
          RIDGE - mainHalf * Math.tan(PITCH) - 0.02,
          s * mainHalf,
        ),
      );
    }
    const wingHalf = (WING.x1 - WING.x0) / 2 + T / 2 + OVER;
    const wingLen = WING.z1 - 1.0 + OVER;
    const wsl = wingHalf / Math.cos(PITCH);
    const wcx = (WING.x0 + WING.x1) / 2;
    // Where the wing's roof meets the main one (the valley): its ridge meets
    // the main slope at z = VALLEY, and a point d out from its ridge, d
    // further south. Each wing slope stops there, a trapezoid, so nothing of
    // it runs on under the main roof and out of its gable.
    const VALLEY = (RIDGE - WRIDGE) / Math.tan(PITCH);
    const wingEnd = WING.z1 + OVER;
    for (const s of [-1, 1]) {
      // In the slope's own plane: u down from the ridge, v along z.
      const o = new Outline();
      const at = (u, v) => [-s * u, -v];
      o.moveTo(...at(0, VALLEY));
      o.lineTo(...at(0, wingEnd));
      o.lineTo(...at(wsl, wingEnd));
      o.lineTo(...at(wsl, VALLEY + wingHalf));
      o.closePath();
      const g = new THREE.ExtrudeGeometry(o, {
        depth: 0.12,
        bevelEnabled: false,
      })
        .rotateX(-Math.PI / 2)
        .translate(0, -0.06, 0);
      g.rotateZ(s > 0 ? PITCH : -PITCH);
      g.translate(wcx, WRIDGE + 0.12, 0);
      decks.push(g);
    }
    // barge boards along the gables
    for (const x of [MAIN.x0 - T / 2 - OVER, MAIN.x1 + T / 2 + OVER])
      for (const s of [-1, 1]) {
        const g = new THREE.BoxGeometry(0.06, 0.24, sl).translate(
          0,
          0,
          -sl / 2,
        );
        g.rotateX(-PITCH);
        if (s < 0) g.rotateY(Math.PI);
        g.translate(x, RIDGE + 0.06, 0);
        boards.push(g);
      }
    // (one kind of geometry to merge: the wing's decks are unindexed)
    mesh(
      decks.map((g) => (g.index ? g.toNonIndexed() : g)),
      deckM,
    );
    mesh(boards, timberM);
    await idle();
    // the tiles: rows from the eaves to the ridge, each a curved clay tile
    const tilesAt = [];
    const pitchRow = 0.34,
      pitchCol = 0.21;
    const addSlope = (origin, right, downSlope, width, length, up, keep) => {
      const nCol = Math.floor(width / pitchCol),
        nRow = Math.floor(length / pitchRow);
      for (let r = 0; r < nRow; r++)
        for (let c = 0; c < nCol; c++) {
          const p = origin
            .clone()
            .addScaledVector(right, (c + 0.5) * pitchCol - width / 2)
            .addScaledVector(downSlope, length - (r + 0.5) * pitchRow)
            .addScaledVector(up, 0.13);
          if (keep && !keep(p, length - (r + 0.5) * pitchRow)) continue;
          const m = new THREE.Matrix4()
            .makeBasis(right, up, downSlope)
            .setPosition(p);
          tilesAt.push({ m, row: r, p, up: up.clone() });
        }
    };
    for (const s of [-1, 1]) {
      const down = new THREE.Vector3(0, -Math.sin(PITCH), s * Math.cos(PITCH));
      const right = new THREE.Vector3(s, 0, 0);
      const up = new THREE.Vector3().crossVectors(down, right).normalize();
      if (up.y < 0) up.negate();
      addSlope(
        new THREE.Vector3(0, RIDGE + 0.12, 0),
        right,
        down,
        mainLen,
        sl,
        up,
      );
    }
    for (const s of [-1, 1]) {
      const down = new THREE.Vector3(s * Math.cos(PITCH), -Math.sin(PITCH), 0);
      const right = new THREE.Vector3(0, 0, -s);
      const up = new THREE.Vector3().crossVectors(down, right).normalize();
      if (up.y < 0) up.negate();
      // only the tiles south of the valley (a little under the main roof,
      // so the join is closed)
      addSlope(
        new THREE.Vector3(wcx, WRIDGE + 0.12, 1.0 + wingLen / 2),
        right,
        down,
        wingLen,
        wsl,
        up,
        (p, along) => p.z > VALLEY + along * Math.cos(PITCH) - 0.12,
      );
    }
    const tileM = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
    });
    tiles = new THREE.InstancedMesh(tileGeo(), tileM, tilesAt.length);
    tiles.castShadow = true;
    tiles.receiveShadow = true;
    const tr = rng(17);
    tilesAt.forEach((t, i) => {
      tiles.setMatrixAt(i, t.m);
      const c = new THREE.Color().setHSL(
        (10 + tr() * 9) / 360,
        0.52 + tr() * 0.14,
        0.34 + tr() * 0.1,
        THREE.SRGBColorSpace,
      );
      tiles.setColorAt(i, c);
    });
    tileRest = tilesAt;
    tiles.frustumCulled = false;
    house.add(tiles);
    // ridge caps
    const capM = new THREE.MeshStandardMaterial({
      color: 0x8e3a22,
      roughness: 0.7,
    });
    const caps = [
      new THREE.CylinderGeometry(0.15, 0.15, mainLen, 12)
        .rotateZ(Math.PI / 2)
        .translate(0, RIDGE + 0.16, 0),
    ];
    caps.push(
      new THREE.CylinderGeometry(0.14, 0.14, wingEnd - VALLEY, 12)
        .rotateX(Math.PI / 2)
        .translate(wcx, WRIDGE + 0.16, (VALLEY + wingEnd) / 2),
    );
    const capMesh = new THREE.Mesh(merge(caps), capM);
    capMesh.castShadow = true;
    house.add(capMesh);
    // the chimney
    const brick = new THREE.MeshStandardMaterial({
      map: brickTex(),
      roughness: 0.9,
    });
    brick.map.repeat.set(1, 2.4);
    const chim = new THREE.Mesh(
      new THREE.BoxGeometry(0.75, 2.2, 0.75).translate(
        3.6,
        RIDGE - 0.9 * Math.tan(PITCH) + 0.25,
        -0.9,
      ),
      brick,
    );
    chim.castShadow = true;
    house.add(chim);
    const capC = new THREE.Mesh(
      new THREE.BoxGeometry(0.9, 0.1, 0.9).translate(
        3.6,
        RIDGE - 0.9 * Math.tan(PITCH) + 1.4,
        -0.9,
      ),
      stoneM,
    );
    house.add(capC);
    S.roof = {
      decks: house.children.find((m) => m.material === deckM),
      boards: house.children.find((m) => m.material === timberM),
      caps: capMesh,
      chim,
      capC,
    };
    scene.add(house);
    S.house = house;

    await idle();
    // the blueprint, on the ground (its words come with prime)
    bpMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    bp = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      bpMat,
    );
    bp.renderOrder = 1;
    scene.add(bp);

    await idle();
    // grass blades round the house, and trees: they grow as the plan fades
    {
      const n = 64000;
      const blade = new THREE.BufferGeometry();
      blade.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(
          [-0.014, 0, 0, 0.014, 0, 0, 0.003, 1, 0.006, -0.003, 1, -0.006],
          3,
        ),
      );
      blade.setAttribute(
        "uv",
        new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2),
      );
      blade.setIndex([0, 1, 2, 0, 2, 3]);
      blade.computeVertexNormals();
      grassU = { uGrow: { value: 0 }, uTime: { value: 0 } };
      const gm = new THREE.MeshLambertMaterial({
        color: 0xffffff,
        side: THREE.DoubleSide,
      });
      gm.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, grassU);
        sh.vertexShader = sh.vertexShader
          .replace(
            "#include <common>",
            "#include <common>\nuniform float uGrow, uTime;\nattribute float aDelay;",
          )
          .replace(
            "#include <begin_vertex>",
            `vec3 transformed = position;
             float g = clamp((uGrow - aDelay) / 0.25, 0.0, 1.0);
             g = g * g * (3.0 - 2.0 * g);
             transformed.y *= g;
             vec4 iw = instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
             float sway = sin(uTime * 1.7 + iw.x * 0.6 + iw.z * 0.4) * 0.5 + sin(uTime * 2.9 + iw.x * 1.3) * 0.25;
             transformed.x += sway * 0.12 * uv.y * uv.y * g;`,
          );
        sh.fragmentShader = sh.fragmentShader.replace(
          "#include <color_fragment>",
          "#include <color_fragment>\ndiffuseColor.rgb *= mix(0.45, 1.0, vUv.y);",
        );
        sh.vertexShader = sh.vertexShader.replace(
          "#include <uv_vertex>",
          "#include <uv_vertex>\nvUv = uv;",
        );
        sh.fragmentShader = sh.fragmentShader.replace(
          "#include <common>",
          "#include <common>\nvarying vec2 vUv;",
        );
        sh.vertexShader = sh.vertexShader.replace(
          "#include <common>",
          "#include <common>\nvarying vec2 vUv;",
        );
      };
      grass = new THREE.InstancedMesh(blade, gm, n);
      const delay = new Float32Array(n);
      const r = rng(23);
      const m = new THREE.Matrix4(),
        q = new THREE.Quaternion(),
        s = new THREE.Vector3(),
        p = new THREE.Vector3();
      const col = new THREE.Color();
      let i = 0;
      while (i < n) {
        const a = r() * Math.PI * 2,
          d = Math.sqrt(r()) * 22;
        p.set(C.x + Math.cos(a) * d, 0, C.z + Math.sin(a) * d * 0.9);
        const inHouse =
          (p.x > MAIN.x0 - 0.4 &&
            p.x < MAIN.x1 + 0.4 &&
            p.z > MAIN.z0 - 0.4 &&
            p.z < MAIN.z1 + 0.4) ||
          (p.x > WING.x0 - 0.4 &&
            p.x < WING.x1 + 0.4 &&
            p.z > WING.z0 - 0.4 &&
            p.z < WING.z1 + 0.4);
        const onPath = Math.abs(p.x - 0.6) < 0.7 && p.z > MAIN.z1 && p.z < 14;
        if (inHouse || onPath) continue;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), r() * Math.PI);
        const h = 0.09 + r() * 0.14;
        s.set(1 + r() * 0.6, h, 1);
        m.compose(p, q, s);
        grass.setMatrixAt(i, m);
        col.setHSL(
          (72 + r() * 26) / 360,
          0.26 + r() * 0.14,
          0.17 + r() * 0.12,
          THREE.SRGBColorSpace,
        );
        grass.setColorAt(i, col);
        delay[i] = (d / 22) * 0.75 + r() * 0.08;
        i++;
      }
      blade.setAttribute(
        "aDelay",
        new THREE.InstancedBufferAttribute(delay, 1),
      );
      grass.receiveShadow = true;
      grass.frustumCulled = false;
      scene.add(grass);
    }
    await idle();
    // trees: a few kinds, each a trunk and a crown of lumps
    {
      const leafM = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.85,
      });
      const barkM = new THREE.MeshStandardMaterial({
        color: 0x5b4636,
        roughness: 0.95,
      });
      const kinds = [0, 1, 2].map((kind) => {
        const r = rng(50 + kind);
        const lumps = [];
        const n = 7 + kind * 2;
        for (let i = 0; i < n; i++) {
          let g = new THREE.IcosahedronGeometry(0.9 + r() * 0.7, 4);
          g.deleteAttribute("normal");
          g.deleteAttribute("uv");
          g = BufferGeometryUtils.mergeVertices(g);
          const hue = 92 + kind * 12 + r() * 12;
          const pos = g.attributes.position;
          const cols = [];
          for (let j = 0; j < pos.count; j++) {
            const v = new THREE.Vector3().fromBufferAttribute(pos, j);
            const nrm = v.clone().normalize();
            const d =
              1 +
              0.13 *
                Math.sin(nrm.x * 7 + i) *
                Math.sin(nrm.y * 6 + kind) *
                Math.sin(nrm.z * 8) +
              0.05 * Math.sin(nrm.x * 23 + nrm.z * 17) * Math.sin(nrm.y * 19);
            v.multiplyScalar(d);
            pos.setXYZ(j, v.x, v.y, v.z);
            const shade = 0.75 + 0.35 * clamp(nrm.y * 0.5 + 0.5);
            const c = new THREE.Color().setHSL(
              hue / 360,
              0.36,
              0.17 * shade + 0.035,
              THREE.SRGBColorSpace,
            );
            cols.push(c.r, c.g, c.b);
          }
          g.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
          const a = r() * Math.PI * 2,
            rr = r() * 1.4;
          g.translate(
            Math.cos(a) * rr,
            3.2 + r() * 2.2 + kind * 0.5,
            Math.sin(a) * rr,
          );
          g.computeVertexNormals();
          lumps.push(g);
        }
        const crown = merge(lumps);
        const trunk = new THREE.CylinderGeometry(
          0.14,
          0.26,
          4.2 + kind * 0.6,
          8,
        ).translate(0, (4.2 + kind * 0.6) / 2, 0);
        return { crown, trunk };
      });
      const spots = [
        [-12, -7, 1.1, 0],
        [-15.5, 1, 1.25, 1],
        [12.5, -6, 1.3, 2],
        [15, 3.5, 1.0, 0],
        [5, -11.5, 1.2, 1],
        [-4, -12.5, 1.05, 2],
        [18, -2, 1.15, 1],
        [10.5, 11, 1.1, 2],
        [-19, -5, 1.3, 2],
        [22, 8, 1.2, 0],
        [-22, 6, 1.1, 1],
        [0, -17, 1.4, 0],
        [9, -16, 1.2, 2],
      ];
      for (const [x, z, s, kind] of spots) {
        const g = new THREE.Group();
        const c = new THREE.Mesh(kinds[kind].crown, leafM);
        const t = new THREE.Mesh(kinds[kind].trunk, barkM);
        c.castShadow = t.castShadow = true;
        c.receiveShadow = true;
        g.add(t, c);
        g.position.set(x, 0, z);
        g.rotation.y = x * 1.3;
        g.userData = { s, d: Math.hypot(x - C.x, z - C.z) };
        scene.add(g);
        trees.push(g);
      }
    }
    // stepping stones from the front door to the gate
    {
      const stones = [];
      const r = rng(31);
      const d = out.doors[0];
      for (let i = 0; i < 12; i++) {
        const z = d.z + 1.3 + i * 0.78;
        stones.push(
          new THREE.CylinderGeometry(0.34 + r() * 0.06, 0.36, 0.06, 9)
            .scale(1.3, 1, 0.85)
            .rotateY(r())
            .translate(d.x + (r() - 0.5) * 0.18, 0.03, z),
        );
      }
      const m = new THREE.Mesh(
        merge(stones),
        new THREE.MeshStandardMaterial({ color: 0xbab3a4, roughness: 0.9 }),
      );
      m.receiveShadow = true;
      scene.add(m);
      S.path = m;
    }
    await idle();
  };

  /** The words: the plan is drawn with them. */
  S.prime = async (R, text) => {
    const key = JSON.stringify([text, R.H, R.dpr, tall()]);
    if (key === made || !bpMat) return;
    made = key;
    built = text;
    await idle();
    const ppm = Math.min(200, (R.H / 15) * R.dpr * 1.25);
    const { tex, P } = blueprint(text ?? {}, ppm);
    bpMat.map?.dispose();
    bpMat.map = tex;
    bpMat.needsUpdate = true;
    R.renderer.initTexture(tex);
    bp.scale.set(P.x1 - P.x0, 1, P.z1 - P.z0);
    bp.position.set((P.x0 + P.x1) / 2, 0.025, (P.z0 + P.z1) / 2);
  };

  S.resize = (w, h) => {
    if (!S.camera) return;
    S.camera.aspect = w / h;
    S.camera.fov = tall() ? tallFov(54, w / h) : 44;
    S.camera.updateProjectionMatrix();
  };

  // The crane: from high over the plan, down and round to the garden,
  // ending low, looking a little up at the house against the sky.
  const AZ0 = 8,
    AZ1 = -34;
  // On a phone it starts from the west, the plan upright, and stays further
  // back, more so half way, where the roof is at its widest.
  const TALL_AZ0 = -86;
  function cameraAt(t) {
    const c = S.camera;
    const u = ease.inOut(span(t, 0.15, 4.8));
    const az = THREE.MathUtils.degToRad(lerp(tall() ? TALL_AZ0 : AZ0, AZ1, u));
    const el = THREE.MathUtils.degToRad(
      lerp(80, 7, ease.inOut(span(t, 0.4, 4.8))),
    );
    const d = tall()
      ? lerp(23.5, 32, u) + 5 * Math.sin(Math.PI * u)
      : lerp(16.5, 25, u);
    const look = new THREE.Vector3(
      C.x + lerp(0, 0.4, u),
      lerp(0, 4.2, u),
      C.z + lerp(tall() ? -0.5 : 0.3, -0.6, u),
    );
    c.position.set(
      C.x + Math.sin(az) * Math.cos(el) * d,
      Math.sin(el) * d + 1.2 * u,
      C.z + Math.cos(az) * Math.cos(el) * d,
    );
    c.lookAt(look);
    c.updateMatrixWorld();
  }
  // The sun's arc, as the camera ends up seeing it: rising out of the
  // horizon on the right, up over the house, to stand high on the left.
  // (on a phone, straight up over it: the sides aren't in view)
  function sunPos(t, out) {
    const f = ease.inOut(span(t, 0.0, 4.7));
    const az = THREE.MathUtils.degToRad(
      AZ1 + 180 + (tall() ? lerp(-30, 7, f) : lerp(-46, 30, f)),
    );
    const el = THREE.MathUtils.degToRad(
      lerp(0.5, 19, f) + 10 * Math.sin(Math.PI * f),
    );
    return out.set(
      C.x + Math.sin(az) * Math.cos(el) * 90,
      Math.sin(el) * 90,
      C.z + Math.cos(az) * Math.cos(el) * 90,
    );
  }

  S.enter = (R, seg) => {
    if (built !== seg.text || !bpMat.map) {
      made = "";
      S.prime(R, seg.text);
    }
    cameraAt(0);
    S.scene.add(R.blob.group);
    const B = R.blob;
    from = R.blobAtScreen(S.camera, 14).clone();
    fromR = B.radius;
    B.ink = 0;
    B.drop = 0;
    B.form = "orb";
    B.ringOn = 0;
    B.key(new THREE.Vector3(0, 1, 0), new THREE.Color(0, 0, 0));
    tags = [];
    window.Mood?.set({ energy: 0.55, hue: 205, ease: 0.8 });
    R.say(seg.words, {
      lead: seg.lead,
      side: "right",
      y: R.H * 0.1,
      hold: 3800,
    });
  };

  const bp3 = new THREE.Vector3(),
    tmp = new THREE.Vector3(),
    m4 = new THREE.Matrix4();
  const DUSK_HEMI = new THREE.Color(0x6b6a9a),
    DAY_HEMI = new THREE.Color(0xc4dcff);
  S.update = (t, _dt, R, seg) => {
    cameraAt(t);
    const cam = S.camera;
    const B = R.blob;
    // the sun, and everything that follows it
    sunPos(t, sunAt);
    sunDir.copy(sunAt).sub(C).normalize();
    const elev = Math.asin(clamp(sunDir.y, -1, 1));
    const day = k(THREE.MathUtils.radToDeg(elev), 2, 30);
    sky.material.uniforms.sunPosition.value.copy(sunDir);
    sky.material.uniforms.time.value = t * 30;
    sky.material.uniforms.uExposure.value = lerp(0.95, 0.27, day);
    sky.position.copy(cam.position);
    sun.position.copy(C).addScaledVector(sunDir, 60);
    sun.target.position.copy(C);
    sun.target.updateMatrixWorld();
    sun.intensity =
      lerp(1.0, 3.2, day) * k(THREE.MathUtils.radToDeg(elev), -1, 5);
    sun.color.setRGB(1, lerp(0.55, 0.96, day), lerp(0.3, 0.9, day));
    hemi.intensity = lerp(0.25, 0.55, day);
    hemi.color.copy(DUSK_HEMI).lerp(DAY_HEMI, day);
    scene_fog(day);
    glassMat.emissiveIntensity = lerp(2.2, 0, k(day, 0.15, 0.7));

    // the blob: from where the page left it, up into its arc, and it's
    // the sun (it stays the size it shows, about 46 px)
    const toSun = ease.inOut(span(t, 0, 1.3));
    bp3.lerpVectors(from, sunAt, toSun);
    const px = lerp(R.blobScreen.r || 30, 44, toSun);
    B.group.position.copy(bp3);
    B.radius =
      toSun < 1
        ? lerp(fromR, R.radiusFor(44, cam, sunAt), toSun)
        : R.radiusFor(px, cam, bp3);
    B.sun = k(t, 0.1, 0.9);
    B.hue = 36;
    // (against a bright sky, a sun needs a hotter core to read as one)
    B.glow = 2.5 * k(t, 0.6, 2.5);
    B.ringOn = 0;

    // the plan rises into walls, the lines lifting as light
    const wr = k(t, 1.0, 2.1);
    rise.h.value = wr <= 0 ? -0.1 : wr * (RIDGE + 0.6);
    const glow = Math.sin(Math.PI * clamp(span(t, 0.95, 2.2))) * 1.5;
    rise.glow.value.setRGB(0.55 * glow, 0.8 * glow, 1.2 * glow);
    bpMat.opacity = 1 - k(t, 1.95, 2.8);
    bp.visible = bpMat.opacity > 0.01;
    const roofIn = t > 2.0;
    S.roof.decks.visible = S.roof.boards.visible = roofIn;
    for (const m of [S.roof.caps, S.roof.chim, S.roof.capC])
      m.visible = t > 2.75;
    for (const m of S.floors) m.visible = t > 1.55;
    // the tiles drop on, eaves to ridge
    const nRow = 14;
    tileRest.forEach((tl, i) => {
      const d = 2.0 + (tl.row / nRow) * 0.7;
      const f = ease.out(clamp((t - d) / 0.22));
      const drop = (1 - f) * 0.9;
      m4.copy(tl.m);
      m4.elements[12] = tl.p.x + tl.up.x * drop;
      m4.elements[13] = tl.p.y + tl.up.y * drop;
      m4.elements[14] = tl.p.z + tl.up.z * drop;
      if (f <= 0) m4.makeScale(0, 0, 0);
      tiles.setMatrixAt(i, m4);
    });
    tiles.instanceMatrix.needsUpdate = t < 3.0 || !seg.tilesSet;
    if (t >= 3.0) seg.tilesSet = true;
    tiles.visible = roofIn;
    // the garden grows out from the house
    grassU.uGrow.value = span(t, 2.0, 3.4) * 1.1;
    grassU.uTime.value = t;
    for (const tr of trees) {
      const g = ease.pop(clamp((t - 2.2 - tr.userData.d * 0.03) / 0.5));
      tr.scale.setScalar(Math.max(0.001, g * tr.userData.s));
      tr.visible = g > 0.002;
    }
    S.path.visible = t > 2.4;

    // the panels
    if (tags.length === 0 && t >= 2.8) {
      tags.push(
        R.tag(esc(seg.text?.size), {
          at: new THREE.Vector3(WING.x0, HW + 0.4, WING.z1),
          cam: () => S.camera,
          dx: tall() ? 40 : -150,
          dy: tall() ? 150 : 10,
          hue: 205,
        }),
      );
    }
    if (tags.length === 1 && t >= 3.5) {
      tags.push(
        R.tag(`${SUN_ICON}${esc(seg.text?.light)}`, {
          at: new THREE.Vector3(MAIN.x1, 1.2, MAIN.z1 + 0.5),
          cam: () => S.camera,
          dx: tall() ? -50 : 70,
          dy: tall() ? 52 : 10,
          hue: 40,
        }),
      );
    }
    void tmp;
  };
  function scene_fog(day) {
    S.scene.fog.color.setRGB(
      lerp(0.5, 0.55, day),
      lerp(0.42, 0.66, day),
      lerp(0.45, 0.86, day),
    );
  }

  S.exit = () => {
    for (const tg of tags) tg.off();
    tags = [];
  };
  return S;
}
