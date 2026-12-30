// The flurry's first flash, "cooks.": an agent that cooks with what you
// have. A dark kitchen at night; a rounded fridge swings open and its cold
// light spills across the floor. The agent reads what's inside: a thin
// bracket lands on each leftover (a tomato, two eggs, a pepper, half an
// onion, a block of feta), with its name. The names leave the fridge for a
// small card by the pan, a line each, and the card names the dish they
// make. Then the pan makes it: a shakshuka, steaming, while the light goes
// from the fridge's blue to the lamp's gold.
//
// Two layers. The kitchen is 3D, stylised: soft, rounded forms in a few
// plain materials, lit by the fridge (a spot that casts the one shadow, and
// a glow inside) and a warm pendant over the counter. The agent is a flat
// layer over it (the brackets, the names, the card), in the page's own
// type: what a scene does that a chat can't is look at the fridge itself
// and put its answer where you cook. The blob hangs over the pan at the same
// place on screen as in the other flashes: the camera keeps it there (its
// view is offset so the blob is right of centre) and pushes in along the
// line to it, so the room moves behind it and its words stay put.
//
// World units are metres. Everything is a function of the flash's time, so
// it plays the same each time the reel does.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import {
  canvas2d,
  clamp,
  ease,
  esc,
  FLURRY_SPOT,
  idle,
  k,
  lerp,
  rng,
  span,
  tall,
  tallFov,
  toScreen,
} from "../kit.js";

const { BufferGeometryUtils } = window.THREE;
const merge = (geos) => BufferGeometryUtils.mergeGeometries(geos, false);

// The fridge (its body's outer box), the counter, the pan.
const FR = { x0: -1.08, x1: -0.3, z0: -0.95, z1: -0.27, h: 1.76, wall: 0.05 };
// The fridge is built square to the wall, then stands in the corner turned
// toward us (FR_TURN), its centre moved to FR_AT, so we see into it.
const FR_C = new THREE.Vector3((FR.x0 + FR.x1) / 2, 0, (FR.z0 + FR.z1) / 2);
const FR_AT = new THREE.Vector3(-0.95, 0, -0.42);
const FR_TURN = 0.6;
const UP = new THREE.Vector3(0, 1, 0);
/** A point of the fridge as built, where it is in the room. */
const inRoom = (x, y, z) =>
  new THREE.Vector3(x, y, z).sub(FR_C).applyAxisAngle(UP, FR_TURN).add(FR_AT);
const COUNTER = { x0: -0.2, x1: 2.2, z0: -0.95, z1: -0.33, h: 0.92 };
const PAN = new THREE.Vector3(0.42, COUNTER.h + 0.035, -0.6);
// Where the blob hangs, over the pan, and where it is on screen.
const BLOB = new THREE.Vector3(0.42, 1.36, -0.6);
const SCREEN = FLURRY_SPOT;
// The camera: from the front right, a little above the blob, and how far it
// pushes in along the line to the blob over the flash.
const CAM_FROM = new THREE.Vector3(1.25, 1.66, 1.55);
const PUSH = 0.08;
// On a phone: from further right and higher, looking along the counter, so
// the fridge stands behind the pan, over it on the screen; and what it
// looks at, the middle of the view.
const TALL_FROM = new THREE.Vector3(2.0, 2.3, 1.35);
const TALL_AIM = new THREE.Vector3(-0.22, 0.95, -0.5);
// The flash is timed for 2 s; a longer or shorter flash scales it.
const LEN = 2;

const FRIDGE_COLD = new THREE.Color(0.82, 0.92, 1.0);
const LAMP_WARM = new THREE.Color(1.0, 0.66, 0.34);

/** A soft round spot, for the steam. */
function puffTexture() {
  const s = 128;
  const [cv, g] = canvas2d(s, s);
  const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.45, "rgba(255,255,255,0.45)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The sauce: tomato red, cooked darker at the edge, with flecks of
 * parsley and pepper, drawn once. */
function sauceTexture() {
  const s = 512;
  const [cv, g] = canvas2d(s, s);
  const r = rng(7);
  const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, "#c8361c");
  gr.addColorStop(0.75, "#a92914");
  gr.addColorStop(1, "#6e1a0c");
  g.fillStyle = gr;
  g.fillRect(0, 0, s, s);
  // swirls of lighter sauce and oil
  for (let i = 0; i < 70; i++) {
    g.strokeStyle = `rgba(${230 + r() * 25},${90 + r() * 50},${40 + r() * 30},${0.12 + r() * 0.18})`;
    g.lineWidth = 3 + r() * 10;
    g.beginPath();
    const a = r() * Math.PI * 2,
      d = r() * s * 0.42;
    g.arc(
      s / 2 + Math.cos(a) * d,
      s / 2 + Math.sin(a) * d,
      8 + r() * 40,
      r() * 6,
      r() * 6 + 1.5,
    );
    g.stroke();
  }
  // pieces of pepper and onion
  for (let i = 0; i < 40; i++) {
    g.fillStyle = r() < 0.5 ? "rgba(220,60,30,0.9)" : "rgba(235,200,170,0.7)";
    const a = r() * Math.PI * 2,
      d = Math.sqrt(r()) * s * 0.44;
    g.beginPath();
    g.ellipse(
      s / 2 + Math.cos(a) * d,
      s / 2 + Math.sin(a) * d,
      4 + r() * 6,
      3 + r() * 4,
      r() * 3,
      0,
      Math.PI * 2,
    );
    g.fill();
  }
  // parsley
  for (let i = 0; i < 160; i++) {
    g.fillStyle = `rgba(${40 + r() * 30},${110 + r() * 50},${40 + r() * 20},0.95)`;
    const a = r() * Math.PI * 2,
      d = Math.sqrt(r()) * s * 0.46;
    g.fillRect(
      s / 2 + Math.cos(a) * d,
      s / 2 + Math.sin(a) * d,
      2 + r() * 5,
      2 + r() * 4,
    );
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** The wall: dark plaster, softly mottled. */
function plasterTexture() {
  const s = 256;
  const [cv, g] = canvas2d(s, s);
  const r = rng(3);
  g.fillStyle = "#23292c";
  g.fillRect(0, 0, s, s);
  for (let i = 0; i < 900; i++) {
    const l = 12 + r() * 10;
    g.fillStyle = `hsla(195 10% ${l}% / 0.25)`;
    g.beginPath();
    g.arc(r() * s, r() * s, 2 + r() * 14, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 2);
  return t;
}

/** The splashback behind the counter: small square glazed tiles, each a
 * little different. */
function splashTexture() {
  const s = 512,
    n = 16,
    c = s / n;
  const [cv, g] = canvas2d(s, s);
  const r = rng(9);
  g.fillStyle = "#c9c2b2";
  g.fillRect(0, 0, s, s);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const l = 26 + r() * 6;
      g.fillStyle = `hsl(${168 + r() * 10} 22% ${l}%)`;
      g.fillRect(x * c + 1.5, y * c + 1.5, c - 3, c - 3);
    }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(6, 1.2);
  t.anisotropy = 8;
  return t;
}

/** The worktop: oiled wood, the grain running along it. */
function woodTexture() {
  const w = 1024,
    h = 128;
  const [cv, g] = canvas2d(w, h);
  const r = rng(13);
  g.fillStyle = "#5a3820";
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < 140; i++) {
    const y = r() * h;
    g.strokeStyle = `rgba(${r() < 0.5 ? "30,16,6" : "140,92,52"},${0.12 + r() * 0.2})`;
    g.lineWidth = 0.6 + r() * 2.2;
    g.beginPath();
    g.moveTo(0, y);
    for (let x = 0; x <= w; x += 32)
      g.lineTo(x, y + Math.sin(x * 0.006 + i) * (2 + r() * 2));
    g.stroke();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(2, 1);
  t.anisotropy = 8;
  return t;
}

/** The onion's cut face: rings. */
function ringsTexture() {
  const s = 128;
  const [cv, g] = canvas2d(s, s);
  g.fillStyle = "#efe2ea";
  g.fillRect(0, 0, s, s);
  for (let i = 1; i < 8; i++) {
    g.strokeStyle = `rgba(150,70,120,${0.35 + i * 0.04})`;
    g.lineWidth = 2.2;
    g.beginPath();
    g.arc(s / 2, s / 2, (i / 8) * (s / 2 - 2), 0, Math.PI * 2);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A sphere pushed out into lobes around its axis (the pepper). */
/** A milk carton's print: white, a blue band, a cow's spots, nothing to
 * read. */
function cartonTexture() {
  const [cv, g] = canvas2d(128, 256);
  g.fillStyle = "#f4f1ea";
  g.fillRect(0, 0, 128, 256);
  g.fillStyle = "#2f6fc4";
  g.fillRect(0, 150, 128, 46);
  g.fillStyle = "#222";
  for (const [x, y, r] of [
    [30, 80, 14],
    [80, 100, 10],
    [100, 60, 8],
  ]) {
    g.beginPath();
    g.ellipse(x, y, r * 1.3, r, 0.4, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A striped cotton tea towel. */
function towelTexture() {
  const [cv, g] = canvas2d(128, 256);
  g.fillStyle = "#f2ebdc";
  g.fillRect(0, 0, 128, 256);
  g.fillStyle = "#c63a2a";
  for (const y of [26, 40, 210, 224]) g.fillRect(0, y, 128, 7);
  g.fillRect(0, 120, 128, 16);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A spray of leaves (a herb, a trailing plant): small flattened spheres
 * round a point, merged into one mesh. */
function leaves(n, spread, height, seed, size = 0.028) {
  const r = rng(seed);
  const geos = [];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2,
      d = r() * spread;
    geos.push(
      new THREE.SphereGeometry(size * (0.7 + r() * 0.5), 10, 6)
        .scale(1, 0.14, 0.72)
        .rotateX((r() - 0.5) * 0.8)
        .rotateZ(-0.3 - r() * 0.7)
        .rotateY(a)
        .translate(Math.cos(a) * d, r() * height, Math.sin(a) * d),
    );
  }
  return merge(geos);
}

function lobed(r, lobes, depth) {
  const g = new THREE.SphereGeometry(r, 40, 28);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const a = Math.atan2(v.z, v.x);
    const h = v.y / r; // -1..1
    const s = (1 + depth * Math.cos(a * lobes)) * (1 - 0.18 * Math.max(0, -h));
    v.x *= s;
    v.z *= s;
    v.y *= 1.12;
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

const std = (o) => new THREE.MeshStandardMaterial(o);

// The leftovers are drawn larger than life, so they read at a glance.
const SIZE = 1.6;

/** What the agent reads in the fridge: each mark is one or more leftovers
 * (by their place in `leftovers()`), the bracket's half size round them (m),
 * and when it lands (the choreography's seconds). */
const MARKS = [
  { of: [0], r: 0.1, at: 0.3 },
  { of: [1, 2], r: 0.11, at: 0.38 },
  { of: [3], r: 0.1, at: 0.46 },
  { of: [4], r: 0.09, at: 0.54 },
  { of: [5], r: 0.09, at: 0.62 },
];
/** How far each name is moved to the side on a phone (px). */
const TALL_SIDES = [-7, 0, 9, -4, 0];
/** The names leave for the card, one after another, each over FLY. */
const LEAVE = 0.86,
  FLY = 0.26,
  GAP = 0.05;
/** Then the card names the dish, and the pan makes it. */
const DISH = 1.36;

/** A ring drawn by hand round a thing, in a 100 × 100 box: a little more
 * than once round, never quite a circle. */
function scribble(seed) {
  const r = rng(seed);
  const a0 = -2.2 + r() * 0.6,
    turn = Math.PI * 2 * (1.12 + r() * 0.08);
  const pts = [];
  for (let i = 0; i <= 28; i++) {
    const u = i / 28;
    const a = a0 + turn * u;
    const rr = 44 + Math.sin(u * 9 + seed) * 2.5 - u * 4;
    pts.push(
      `${(50 + Math.cos(a) * rr * 1.05).toFixed(1)} ${(50 + Math.sin(a) * rr * 0.92).toFixed(1)}`,
    );
  }
  return `M${pts.join(" L")}`;
}
const TICK = "M1.5 7.5 L5.5 11 L13 1.5";

/** The leftovers: each a group, its home on a shelf, how fast it spins. */
function leftovers() {
  const out = [];
  const add = (obj, home, spin) => {
    const g = new THREE.Group();
    g.add(obj);
    g.traverse((m) => {
      if (m.isMesh) m.castShadow = true;
    });
    out.push({ g, home: inRoom(...home), spin, ph: out.length });
  };
  // a tomato, its calyx
  {
    const t = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.SphereGeometry(0.055, 32, 20).scale(1, 0.84, 1),
      std({ color: 0xd8331c, roughness: 0.28 }),
    );
    const calyx = new THREE.Mesh(
      new THREE.ConeGeometry(0.03, 0.012, 5).translate(0, 0.048, 0),
      std({ color: 0x3f7a2a, roughness: 0.6 }),
    );
    t.add(body, calyx);
    add(t, [-0.82, 1.09, -0.48], 1.3);
  }
  // two eggs
  const eggM = std({ color: 0xf1e3cc, roughness: 0.55 });
  for (const [i, x] of [
    [0, -0.6],
    [1, -0.53],
  ]) {
    const e = new THREE.Mesh(
      new THREE.SphereGeometry(0.03, 24, 16).scale(1, 1.3, 1),
      eggM,
    );
    add(e, [x, 1.43, -0.44 - i * 0.03], 0.9);
  }
  // a red pepper, its stem
  {
    const t = new THREE.Group();
    const body = new THREE.Mesh(
      lobed(0.05, 3, 0.1),
      std({ color: 0xc8261a, roughness: 0.22 }),
    );
    const stem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.008, 0.01, 0.035, 8).translate(0, 0.07, 0),
      std({ color: 0x2f6b25, roughness: 0.5 }),
    );
    t.add(body, stem);
    add(t, [-0.5, 1.09, -0.5], 1.6);
  }
  // half an onion, cut face up
  {
    const t = new THREE.Group();
    const skin = new THREE.Mesh(
      new THREE.SphereGeometry(
        0.045,
        28,
        14,
        0,
        Math.PI * 2,
        Math.PI / 2,
        Math.PI / 2,
      ),
      std({ color: 0x8a3b5c, roughness: 0.5, side: THREE.DoubleSide }),
    );
    const face = new THREE.Mesh(
      new THREE.CircleGeometry(0.045, 28).rotateX(-Math.PI / 2),
      std({ map: ringsTexture(), roughness: 0.35 }),
    );
    t.add(skin, face);
    add(t, [-0.86, 0.69, -0.46], 1.1);
  }
  // a block of feta
  {
    const f = new THREE.Mesh(
      new RoundedBoxGeometry(0.09, 0.05, 0.065, 3, 0.012),
      std({ color: 0xf4f0e4, roughness: 0.85 }),
    );
    add(f, [-0.62, 0.68, -0.46], 0.8);
  }
  return out;
}

export function fridgeScene({ id, cat, beats, hue, face, flash }) {
  const S = {
    id,
    cat,
    hue,
    beats,
    flash,
    blob: "mesh",
    // its result, in the choreography's seconds, at the flash's length
    still: (1.8 * beats * 0.8) / LEN, // (a beat is 0.8 s)
    scene: null,
    camera: null,
  };
  let near,
    unit,
    door,
    spot,
    glow,
    lamp,
    lampBulb,
    hemi,
    inner,
    panel,
    items = [],
    dish,
    sauce,
    eggs = [],
    steam = [],
    labels = [],
    marks = [],
    card = null;
  const dir = new THREE.Vector3();
  const ctr = new THREE.Vector3(),
    edge = new THREE.Vector3();
  const sc = { x: 0, y: 0, z: 0 },
    sp = { x: 0, y: 0, z: 0 },
    se = { x: 0, y: 0, z: 0 };

  S.load = async (R) => {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(37, R.W / R.H, 0.05, 60);
    S.scene = scene;
    S.camera = camera;
    scene.background = new THREE.Color(0x07090d);
    scene.fog = new THREE.Fog(0x07090d, 4.5, 9);

    // the room: a floor that takes the fridge's light, a plaster wall, a
    // splashback of glazed tiles behind the counter
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 10).rotateX(-Math.PI / 2),
      std({ color: 0x2c2a2a, roughness: 0.42, metalness: 0.05 }),
    );
    floor.receiveShadow = true;
    const wall = new THREE.Mesh(
      new THREE.PlaneGeometry(14, 4).translate(0, 2, -0.96),
      std({ map: plasterTexture(), roughness: 0.9 }),
    );
    wall.receiveShadow = true;
    const splash = new THREE.Mesh(
      new THREE.PlaneGeometry(COUNTER.x1 - COUNTER.x0, 0.62).translate(
        (COUNTER.x0 + COUNTER.x1) / 2,
        COUNTER.h + 0.31,
        -0.955,
      ),
      std({ map: splashTexture(), roughness: 0.5, metalness: 0 }),
    );
    splash.receiveShadow = true;
    scene.add(floor, wall, splash);

    // the counter: cupboards, a worktop of dark wood, a tile upstand
    {
      const w = COUNTER.x1 - COUNTER.x0,
        d = COUNTER.z1 - COUNTER.z0;
      const cx = (COUNTER.x0 + COUNTER.x1) / 2,
        cz = (COUNTER.z0 + COUNTER.z1) / 2;
      const body = new THREE.Mesh(
        new RoundedBoxGeometry(
          w,
          COUNTER.h - 0.06,
          d - 0.04,
          3,
          0.02,
        ).translate(cx, (COUNTER.h - 0.06) / 2, cz - 0.02),
        std({ color: 0x31443f, roughness: 0.6 }),
      );
      const top = new THREE.Mesh(
        new RoundedBoxGeometry(w + 0.04, 0.06, d + 0.02, 3, 0.012).translate(
          cx,
          COUNTER.h - 0.03,
          cz,
        ),
        std({ map: woodTexture(), roughness: 0.42 }),
      );
      // the doors' seams and handles
      const seams = [],
        knobs = [];
      for (let x = COUNTER.x0 + 0.6; x < COUNTER.x1; x += 0.6) {
        seams.push(
          new THREE.BoxGeometry(0.006, COUNTER.h - 0.14, 0.004).translate(
            x,
            (COUNTER.h - 0.06) / 2,
            COUNTER.z1 - 0.019,
          ),
        );
        knobs.push(
          new THREE.SphereGeometry(0.014, 12, 8).translate(
            x - 0.05,
            COUNTER.h - 0.2,
            COUNTER.z1 - 0.01,
          ),
        );
        knobs.push(
          new THREE.SphereGeometry(0.014, 12, 8).translate(
            x + 0.05,
            COUNTER.h - 0.2,
            COUNTER.z1 - 0.01,
          ),
        );
      }
      const seamM = new THREE.Mesh(merge(seams), std({ color: 0x1c2624 }));
      const knobM = new THREE.Mesh(
        merge(knobs),
        std({ color: 0xc9a46a, metalness: 0.8, roughness: 0.3 }),
      );
      for (const m of [body, top]) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      scene.add(body, top, seamM, knobM);
    }

    // what makes it someone's kitchen: a shelf of jars and books over the
    // tiles, a pot of basil, a crock of wooden spoons, a tea towel over the
    // edge, half a lemon on a board
    {
      const H = COUNTER.h;
      const things = new THREE.Group();
      const wood = std({ map: woodTexture(), roughness: 0.5 });
      // the shelf, on two brackets
      const shelfY = H + 0.74;
      const shelf = new THREE.Mesh(
        new RoundedBoxGeometry(1.15, 0.035, 0.2, 2, 0.008).translate(
          1.42,
          shelfY,
          -0.86,
        ),
        wood,
      );
      const brackets = new THREE.Mesh(
        merge([
          new THREE.BoxGeometry(0.02, 0.12, 0.02).translate(
            0.95,
            shelfY - 0.07,
            -0.93,
          ),
          new THREE.BoxGeometry(0.02, 0.12, 0.02).translate(
            1.89,
            shelfY - 0.07,
            -0.93,
          ),
        ]),
        std({ color: 0x1b1b1b, metalness: 0.6, roughness: 0.4 }),
      );
      things.add(shelf, brackets);
      // jars: glass, with what's in them, and wooden lids
      const glassJar = std({
        color: 0xdfeee8,
        roughness: 0.08,
        transparent: true,
        opacity: 0.35,
      });
      const lidM = std({ color: 0x8a5a34, roughness: 0.5 });
      const jarLids = [];
      for (const [x, h, col] of [
        [1.0, 0.17, 0xe08a2a], // red lentils
        [1.1, 0.22, 0xf2d27a], // pasta
        [1.2, 0.14, 0xf1ece0], // rice
      ]) {
        const fill = new THREE.Mesh(
          new THREE.CylinderGeometry(0.038, 0.038, h * 0.75, 20).translate(
            x,
            shelfY + 0.02 + (h * 0.75) / 2,
            -0.85,
          ),
          std({ color: col, roughness: 0.85 }),
        );
        const jar = new THREE.Mesh(
          new THREE.CylinderGeometry(0.043, 0.043, h, 20).translate(
            x,
            shelfY + 0.02 + h / 2,
            -0.85,
          ),
          glassJar,
        );
        jarLids.push(
          new THREE.CylinderGeometry(0.045, 0.045, 0.022, 20).translate(
            x,
            shelfY + 0.03 + h,
            -0.85,
          ),
        );
        things.add(fill, jar);
      }
      things.add(new THREE.Mesh(merge(jarLids), lidM));
      // two cookbooks standing, one lying
      for (const [x, w, h, col, lie] of [
        [1.42, 0.035, 0.24, 0xd59a2c, false],
        [1.465, 0.03, 0.22, 0x2f5c7a, false],
        [1.6, 0.17, 0.035, 0xa8322a, true],
      ]) {
        const b = new THREE.Mesh(
          new RoundedBoxGeometry(w, h, 0.16, 2, 0.004).translate(
            x,
            shelfY + 0.018 + h / 2,
            -0.86,
          ),
          std({ color: col, roughness: 0.7 }),
        );
        if (!lie) b.rotation.z = 0;
        things.add(b);
      }
      // a small pot on the shelf with a plant trailing over its edge
      const potM = std({ color: 0xb8623d, roughness: 0.8 });
      const shelfPot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.045, 0.1, 20).translate(
          1.8,
          shelfY + 0.068,
          -0.85,
        ),
        potM,
      );
      const trail = new THREE.Mesh(
        merge([
          leaves(22, 0.07, 0.06, 21, 0.024).translate(
            1.8,
            shelfY + 0.12,
            -0.85,
          ),
          leaves(14, 0.03, 0.22, 22, 0.022).translate(
            1.84,
            shelfY - 0.2,
            -0.78,
          ),
        ]),
        std({ color: 0x4c8a3a, roughness: 0.6 }),
      );
      things.add(shelfPot, trail);
      // a pot of basil on the counter
      const basilPot = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.047, 0.11, 24).translate(
          1.02,
          H + 0.055,
          -0.82,
        ),
        potM,
      );
      const basil = new THREE.Mesh(
        leaves(44, 0.065, 0.12, 31, 0.024).translate(1.02, H + 0.12, -0.82),
        std({ color: 0x5aa43e, roughness: 0.5 }),
      );
      // a crock of wooden spoons
      const crock = new THREE.Mesh(
        new THREE.CylinderGeometry(0.06, 0.055, 0.16, 24).translate(
          1.32,
          H + 0.08,
          -0.84,
        ),
        std({ color: 0x2c4a5c, roughness: 0.35 }),
      );
      const spoonGeos = [];
      for (const [tilt, turn, len] of [
        [0.18, 0.4, 0.3],
        [-0.14, 1.9, 0.27],
        [0.08, 3.6, 0.33],
      ]) {
        spoonGeos.push(
          new THREE.CylinderGeometry(0.007, 0.009, len, 8)
            .translate(0, len / 2, 0)
            .rotateZ(tilt)
            .rotateY(turn)
            .translate(1.32, H + 0.05, -0.84),
          new THREE.SphereGeometry(0.022, 12, 8)
            .scale(1, 1.4, 0.4)
            .translate(0, len + 0.02, 0)
            .rotateZ(tilt)
            .rotateY(turn)
            .translate(1.32, H + 0.05, -0.84),
        );
      }
      const spoons = new THREE.Mesh(
        merge(spoonGeos),
        std({ color: 0xc89a64, roughness: 0.6 }),
      );
      // a board with half a lemon, by the pan
      const board = new THREE.Mesh(
        new RoundedBoxGeometry(0.26, 0.022, 0.17, 2, 0.008).translate(
          0.86,
          H + 0.011,
          -0.5,
        ),
        wood,
      );
      board.rotation.y = 0;
      const lemon = new THREE.Group();
      const peel = new THREE.Mesh(
        new THREE.SphereGeometry(
          0.04,
          24,
          12,
          0,
          Math.PI * 2,
          Math.PI / 2,
          Math.PI / 2,
        ),
        std({ color: 0xf2c51e, roughness: 0.45, side: THREE.DoubleSide }),
      );
      const flesh = new THREE.Mesh(
        new THREE.CircleGeometry(0.038, 24).rotateX(-Math.PI / 2),
        std({
          color: 0xf7e27a,
          roughness: 0.3,
          emissive: new THREE.Color(0.08, 0.06, 0),
        }),
      );
      lemon.add(peel, flesh);
      lemon.position.set(0.86, H + 0.062, -0.5);
      // a tea towel over the worktop's front edge
      const towel = new THREE.Mesh(
        new THREE.PlaneGeometry(0.16, 0.3).translate(
          1.2,
          H - 0.17,
          COUNTER.z1 + 0.013,
        ),
        std({ map: towelTexture(), roughness: 0.9, side: THREE.DoubleSide }),
      );
      things.add(basilPot, basil, crock, spoons, board, lemon, towel);
      things.traverse((m) => {
        if (m.isMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
      scene.add(things);
    }

    // the pan, on the worktop; the shakshuka in it, which appears as the
    // leftovers land
    {
      const iron = std({ color: 0x1d1d1f, roughness: 0.45, metalness: 0.6 });
      const pts = [];
      for (let i = 0; i <= 10; i++) {
        const u = i / 10;
        pts.push(new THREE.Vector2(0.155 + 0.02 * u ** 2, 0.045 * u));
      }
      const wallG = new THREE.LatheGeometry(pts, 48);
      const pan = new THREE.Group();
      const rim = new THREE.Mesh(wallG, iron);
      rim.material.side = THREE.DoubleSide;
      const base = new THREE.Mesh(
        new THREE.CylinderGeometry(0.157, 0.15, 0.01, 48),
        iron,
      );
      const handle = new THREE.Mesh(
        new RoundedBoxGeometry(0.2, 0.022, 0.036, 2, 0.01).translate(
          0.27,
          0.035,
          0,
        ),
        iron,
      );
      for (const m of [rim, base, handle]) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
      pan.add(rim, base, handle);
      pan.position.set(PAN.x, COUNTER.h, PAN.z);
      pan.rotation.y = -0.5;
      scene.add(pan);

      dish = new THREE.Group();
      dish.position.set(PAN.x, COUNTER.h + 0.012, PAN.z);
      sauce = new THREE.Mesh(
        new THREE.CylinderGeometry(0.158, 0.152, 0.02, 48).translate(
          0,
          0.01,
          0,
        ),
        std({ map: sauceTexture(), roughness: 0.32 }),
      );
      sauce.receiveShadow = true;
      dish.add(sauce);
      const white = std({ color: 0xfbf7ee, roughness: 0.3 });
      const yolk = std({
        color: 0xffa21e,
        roughness: 0.16,
        emissive: new THREE.Color(0.3, 0.12, 0),
      });
      for (const [x, z] of [
        [-0.05, 0.035],
        [0.055, -0.04],
      ]) {
        const e = new THREE.Group();
        const w = new THREE.Mesh(
          new THREE.SphereGeometry(0.05, 28, 12).scale(1, 0.12, 0.86),
          white,
        );
        const y = new THREE.Mesh(
          new THREE.SphereGeometry(0.019, 20, 12)
            .scale(1, 0.7, 1)
            .translate(0.005, 0.006, 0),
          yolk,
        );
        e.add(w, y);
        e.position.set(x, 0.022, z);
        dish.add(e);
        eggs.push(e);
      }
      scene.add(dish);

      // steam: soft puffs rising from the pan
      const puff = puffTexture();
      const r = rng(11);
      for (let i = 0; i < 16; i++) {
        const m = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: puff,
            color: 0xfff2e6,
            transparent: true,
            depthWrite: false,
            opacity: 0,
          }),
        );
        m.userData = {
          x: (r() - 0.5) * 0.2,
          z: (r() - 0.5) * 0.2,
          ph: r(),
          sway: r() * 6,
        };
        steam.push(m);
        scene.add(m);
      }
    }

    // the fridge: a rounded body, open at the front, lit inside; glass
    // shelves; the door on its hinge at the left, with its own shelves
    {
      const body = std({ color: 0xa9c2b6, roughness: 0.35, metalness: 0.05 });
      const w = FR.x1 - FR.x0,
        d = FR.z1 - FR.z0,
        t = FR.wall;
      const cx = (FR.x0 + FR.x1) / 2,
        cz = (FR.z0 + FR.z1) / 2;
      const shell = new THREE.Group();
      // the fridge, turned toward us in the corner (inRoom)
      const turned = new THREE.Group();
      turned.position.copy(FR_AT);
      turned.rotation.y = FR_TURN;
      unit = new THREE.Group();
      unit.position.copy(FR_C).negate();
      turned.add(unit);
      scene.add(turned);
      const part = (sx, sy, sz, x, y, z) =>
        new RoundedBoxGeometry(
          sx,
          sy,
          sz,
          3,
          Math.min(0.02, sx / 2.2, sy / 2.2, sz / 2.2),
        ).translate(x, y, z);
      const outer = new THREE.Mesh(
        merge([
          part(t, FR.h, d, FR.x0 + t / 2, FR.h / 2, cz), // left
          part(t, FR.h, d, FR.x1 - t / 2, FR.h / 2, cz), // right
          part(w, t, d, cx, FR.h - t / 2, cz), // top
          part(w, 0.12, d, cx, 0.06, cz), // plinth
          part(w, FR.h, t, cx, FR.h / 2, FR.z0 + t / 2), // back
        ]),
        body,
      );
      outer.castShadow = true;
      outer.receiveShadow = true;
      // the inside: white, lit from within (its glow rises as it opens)
      inner = std({
        color: 0xeef3f6,
        roughness: 0.6,
        emissive: FRIDGE_COLD.clone(),
        emissiveIntensity: 0,
      });
      const lining = new THREE.Mesh(
        merge([
          new THREE.PlaneGeometry(w - t * 2, FR.h - 0.17 - t).translate(
            cx,
            (FR.h + 0.12 - t) / 2,
            FR.z0 + t + 0.001,
          ),
          new THREE.PlaneGeometry(d - t, FR.h - 0.17 - t)
            .rotateY(Math.PI / 2)
            .translate(FR.x0 + t + 0.001, (FR.h + 0.12 - t) / 2, cz + t / 2),
          new THREE.PlaneGeometry(d - t, FR.h - 0.17 - t)
            .rotateY(-Math.PI / 2)
            .translate(FR.x1 - t - 0.001, (FR.h + 0.12 - t) / 2, cz + t / 2),
        ]),
        inner,
      );
      lining.receiveShadow = true;
      // the light strip at the top inside: bright enough to bloom
      panel = new THREE.MeshBasicMaterial({ color: FRIDGE_COLD.clone() });
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(w - t * 2 - 0.08, 0.05)
          .rotateX(Math.PI / 2)
          .translate(cx, FR.h - t - 0.002, cz + 0.05),
        panel,
      );
      // glass shelves, and a drawer at the bottom
      const glass = new THREE.MeshPhysicalMaterial({
        color: 0xdff2ff,
        roughness: 0.1,
        transmission: 0,
        transparent: true,
        opacity: 0.35,
        depthWrite: false,
      });
      const shelves = new THREE.Mesh(
        merge(
          [0.64, 1.04, 1.38].map((y) =>
            new THREE.BoxGeometry(
              w - t * 2 - 0.01,
              0.012,
              d - t - 0.04,
            ).translate(cx, y, cz + t / 2 - 0.01),
          ),
        ),
        glass,
      );
      const drawer = new THREE.Mesh(
        new RoundedBoxGeometry(
          w - t * 2 - 0.03,
          0.4,
          d - t - 0.06,
          3,
          0.02,
        ).translate(cx, 0.36, cz + t / 2),
        std({
          color: 0xdfeef4,
          roughness: 0.2,
          transparent: true,
          opacity: 0.55,
        }),
      );
      // what stays behind: a jar of jam, a carton of milk, a jar of pickles
      const stay = new THREE.Group();
      const jam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.04, 0.04, 0.11, 20).translate(
          -0.98,
          1.105,
          -0.72,
        ),
        std({ color: 0x8a1830, roughness: 0.15 }),
      );
      const lids = new THREE.Mesh(
        merge([
          new THREE.CylinderGeometry(0.042, 0.042, 0.02, 20).translate(
            -0.98,
            1.17,
            -0.72,
          ),
          new THREE.CylinderGeometry(0.034, 0.034, 0.018, 20).translate(
            -0.4,
            0.804,
            -0.72,
          ),
        ]),
        std({ color: 0xd8a640, metalness: 0.7, roughness: 0.3 }),
      );
      const milk = new THREE.Mesh(
        new THREE.BoxGeometry(0.075, 0.2, 0.075).translate(-0.42, 1.145, -0.74),
        std({ map: cartonTexture(), roughness: 0.6 }),
      );
      const pickles = new THREE.Mesh(
        new THREE.CylinderGeometry(0.032, 0.032, 0.14, 20).translate(
          -0.4,
          0.725,
          -0.72,
        ),
        std({ color: 0x6f8a2c, roughness: 0.12 }),
      );
      stay.add(jam, lids, milk, pickles);
      for (const m of stay.children) m.castShadow = true;
      shell.add(outer, lining, strip, shelves, drawer, stay);
      unit.add(shell);

      // the door: hinged on the left edge of the front, opening toward us
      door = new THREE.Group();
      door.position.set(FR.x0, 0, FR.z1);
      const slab = new THREE.Mesh(
        new RoundedBoxGeometry(w, FR.h, 0.075, 4, 0.03).translate(
          w / 2,
          FR.h / 2,
          0.0375,
        ),
        body,
      );
      slab.castShadow = true;
      slab.receiveShadow = true;
      const handleM = std({ color: 0xd9d3c4, roughness: 0.25, metalness: 0.7 });
      const handle = new THREE.Mesh(
        new RoundedBoxGeometry(0.03, 0.42, 0.035, 2, 0.012).translate(
          w - 0.07,
          1.25,
          0.1,
        ),
        handleM,
      );
      const innerFace = new THREE.Mesh(
        new THREE.PlaneGeometry(w - 0.1, FR.h - 0.2)
          .translate(w / 2, FR.h / 2 + 0.03, -0.001)
          .rotateY(Math.PI),
        inner,
      );
      innerFace.position.x = w; // rotateY(π) mirrored it about the hinge
      // the door's shelves and bottles
      const rails = [],
        bottles = [];
      for (const y of [0.55, 1.0, 1.42]) {
        rails.push(
          new THREE.BoxGeometry(w - 0.14, 0.05, 0.008).translate(
            w / 2,
            y,
            -0.1,
          ),
        );
        rails.push(
          new THREE.BoxGeometry(w - 0.14, 0.008, 0.09).translate(
            w / 2,
            y - 0.025,
            -0.055,
          ),
        );
      }
      const br = rng(5);
      for (const y of [0.55, 1.0]) {
        for (let i = 0; i < 4; i++) {
          const hgt = 0.12 + br() * 0.12;
          bottles.push(
            new THREE.CylinderGeometry(0.026, 0.028, hgt, 16).translate(
              0.14 + i * 0.15,
              y - 0.02 + hgt / 2,
              -0.055,
            ),
          );
        }
      }
      const railM = new THREE.Mesh(merge(rails), glass);
      const bottleM = new THREE.Mesh(
        merge(bottles),
        std({
          color: 0x8fb3a0,
          roughness: 0.15,
          transparent: true,
          opacity: 0.85,
        }),
      );
      bottleM.castShadow = true;
      door.add(slab, handle, innerFace, railM, bottleM);
      unit.add(door);
    }

    // the light: the fridge's glow inside, a spot from it across the floor
    // (the one shadow), a warm lamp over the pan, a little moonlight
    glow = new THREE.PointLight(FRIDGE_COLD, 0, 1.6, 1.4);
    glow.position.set((FR.x0 + FR.x1) / 2, 1.5, FR.z1 + 0.12);
    spot = new THREE.SpotLight(FRIDGE_COLD, 0, 9, 0.82, 0.75, 1.4);
    spot.position.set((FR.x0 + FR.x1) / 2, 1.2, -0.42);
    spot.target.position.set(0.7, 0, 0.9);
    spot.castShadow = true;
    spot.shadow.mapSize.set(1024, 1024);
    spot.shadow.bias = -0.0004;
    spot.shadow.normalBias = 0.02;
    spot.shadow.radius = 4;
    lamp = new THREE.PointLight(LAMP_WARM, 0, 3.2, 1.5);
    lamp.position.set(PAN.x, 1.8, PAN.z + 0.05);
    hemi = new THREE.HemisphereLight(0x6a7ca0, 0x3a2c20, 0.55);
    // the blob's own light: what turns round it is lit by it
    near = new THREE.PointLight(0xfff1dc, 0, 0.9, 1.5);
    near.position.copy(BLOB);
    scene.add(near);
    // the pendant: a dark shade, its bulb (which blooms when it's on)
    const shade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.2, 0.16, 32, 1, true).translate(
        0,
        -0.08,
        0,
      ),
      std({ color: 0x1f2a28, roughness: 0.5, side: THREE.DoubleSide }),
    );
    lampBulb = new THREE.MeshBasicMaterial({ color: new THREE.Color(0, 0, 0) });
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.045, 20, 12).translate(0, -0.12, 0),
      lampBulb,
    );
    const cord = new THREE.Mesh(
      new THREE.CylinderGeometry(0.004, 0.004, 1.2, 6).translate(0, 0.6, 0),
      std({ color: 0x111111 }),
    );
    const pendant = new THREE.Group();
    pendant.add(shade, bulb, cord);
    pendant.position.set(PAN.x, 2.0, PAN.z + 0.05);
    unit.add(glow, spot);
    scene.add(spot.target, lamp, hemi, pendant);

    // the leftovers, on their shelves
    items = leftovers();
    for (const it of items) scene.add(it.g);

    S.resize(R.W, R.H, R);
    await idle();
  };

  S.resize = (w, h) => {
    const cam = S.camera;
    if (!cam) return;
    cam.aspect = w / h;
    const from = tall() ? TALL_FROM : CAM_FROM,
      aim = tall() ? TALL_AIM : BLOB;
    cam.position.copy(from);
    cam.lookAt(aim);
    dir.copy(aim).sub(from);
    if (tall()) {
      cam.fov = tallFov(56, w / h);
      cam.clearViewOffset(); // (and updates the projection)
      return;
    }
    cam.fov = 37;
    // the blob, looked at, is at the middle of the full view; the view is
    // offset so it shows at SCREEN instead
    cam.setViewOffset(w, h, (0.5 - SCREEN.x) * w, (SCREEN.y - 0.5) * -h, w, h);
    cam.updateProjectionMatrix();
  };

  /** The camera at u (0..1 of the flash): looking along the line to the
   * blob, pushing in along it, so the blob stays where it is on screen. */
  function cameraAt(u) {
    const cam = S.camera;
    cam.position
      .copy(tall() ? TALL_FROM : CAM_FROM)
      .addScaledVector(dir, PUSH * ease.inOut(u));
    cam.updateMatrixWorld();
  }

  S.enter = (R, seg) => {
    cameraAt(0);
    // the agent's layer: a mark on each leftover, and the card by the pan
    const x = seg.text ?? {};
    const found = Array.isArray(x.found) ? x.found.map(String) : [];
    card = R.label(
      `<div class="paper">${x.kicker ? `<div class="k">${esc(x.kicker)}</div>` : ""}<ul>${found
        .map(
          (f) =>
            `<li><svg viewBox="0 0 14 12"><path pathLength="1" d="${TICK}"/></svg><span>${esc(f)}</span></li>`,
        )
        .join("")}</ul><div class="dish"><b>${esc(x.title)}</b>${
        x.note ? `<span>${esc(x.note)}</span>` : ""
      }</div></div>`,
      { x: 0, y: 0 },
      null,
      { cls: "fridge-card", show: () => card.on },
    );
    card.on = 0;
    card.lines = [...card.el.querySelectorAll("li")].map((li) => ({
      li,
      text: li.querySelector("span"),
      tick: li.querySelector("path"),
    }));
    const box = card.el.getBoundingClientRect();
    card.dish = card.el.querySelector(".dish");
    marks = MARKS.slice(0, found.length).map((_m, j) => {
      const l = R.label(
        `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path pathLength="1" d="${scribble(j + 3)}"/></svg><span style="--r:${[-4, 3, -2, 5, -3][j % 5]}deg">${esc(found[j])}</span>`,
        { x: 0, y: 0 },
        null,
        { cls: "fridge-mark", show: () => l.on },
      );
      l.on = 0;
      l.size = 0;
      l.box = l.el.querySelector("svg");
      l.ring = l.el.querySelector("path");
      l.word = l.el.querySelector("span");
      // where its name lands on the card: the line's text, from the card's
      // top left (the card is laid out once, so this holds; the paper's
      // tilt is in it)
      const t = card.lines[j].text.getBoundingClientRect();
      l.to = { x: t.left - box.left, y: t.top - box.top + t.height / 2 };
      // (on a phone the leftovers are closer together than their names are
      // wide: two are moved apart, and the last hangs lower)
      l.side = tall() ? (TALL_SIDES[j] ?? 0) : 0;
      l.drop = tall() && j === 4 ? 24 : 0;
      l.word.style.margin = `${l.drop}px 0 0 ${l.side}px`;
      l.ww = l.word.offsetWidth;
      l.wh = l.word.offsetHeight;
      return l;
    });
    labels = [card, ...marks];
    window.Mood?.set({ energy: 0.8, hue, ease: 0.3 });
    R.say(seg.words, {
      lead: seg.lead,
      cls: face,
      hold: beats * 800,
      side: "right",
    });
  };

  S.update = (t, _dt, R, seg) => {
    const u = clamp(t / seg.dur);
    const T = (t * LEN) / seg.dur; // the choreography's own seconds
    cameraAt(u);

    // the door swings open, out of the way
    const open = ease.out(span(T, 0, 0.5));
    door.rotation.y = -lerp(0.32, 2.4, open);
    const lit = lerp(0.25, 1, open);
    glow.intensity = 1.4 * lit;
    // (less on a phone, where the floor it falls on is in view)
    spot.intensity = (tall() ? 2 : 26) * lit;
    inner.emissiveIntensity = 0.15 * lit;
    panel.color.copy(FRIDGE_COLD).multiplyScalar(0.6 + 1.6 * lit);
    // it cooks: the lamp comes up warm
    const warm = ease.inOut(span(T, DISH - 0.4, DISH + 0.4));
    lamp.intensity = 5.5 * warm;
    lampBulb.color.copy(LAMP_WARM).multiplyScalar(5 * warm);
    hemi.intensity = 0.35 + 0.1 * warm;

    // the leftovers stay on their shelves; each turns a little to the light
    // as it's read
    for (const [i, it] of items.entries()) {
      const m = MARKS.find((q) => q.of.includes(i));
      const nod = m ? Math.sin(Math.PI * span(T, m.at, m.at + 0.3)) : 0;
      it.g.position.copy(it.home);
      it.g.position.y += 0.012 * nod;
      it.g.rotation.set(0, 0.35 * nod, 0);
      it.g.scale.setScalar(SIZE);
    }

    // the agent's layer
    const w = R.W,
      h = R.H;
    const cam = S.camera;
    const pan = toScreen(PAN, cam, w, h, sc);
    // the card sits left of the pan, over the dark between fridge and tiles
    // (on a phone, at the foot, in front of the counter)
    const cx = tall()
        ? Math.max(0.3 * w, card.it.w / 2 + 8)
        : pan.x - 0.245 * w,
      cy = tall()
        ? Math.min(0.78 * h, h - 36 - card.it.h / 2)
        : pan.y - 0.2 * h;
    card.it.at.x = cx;
    card.it.at.y = cy;
    // it comes as the first name leaves for it
    card.on = ease.out(span(T, LEAVE, LEAVE + 0.12));
    const left = cx - card.it.w / 2,
      top = cy - card.it.h / 2;
    for (const [j, l] of marks.entries()) {
      const m = MARKS[j];
      // the bracket, round the leftover(s) on screen
      ctr.set(0, 0, 0);
      for (const i of m.of) ctr.add(items[i].g.position);
      ctr.multiplyScalar(1 / m.of.length);
      const at = toScreen(ctr, cam, w, h, sp);
      edge.setFromMatrixColumn(cam.matrixWorld, 0).multiplyScalar(m.r).add(ctr);
      const size = Math.round(
        2 * Math.abs(toScreen(edge, cam, w, h, se).x - at.x),
      );
      if (size !== l.size) {
        l.size = size;
        l.el.style.setProperty("--s", `${size}px`);
      }
      // a ring, drawn round it as if by hand
      const land = ease.inOut(span(T, m.at, m.at + 0.2));
      // its name leaves for the card, and fades into the card's line
      const t0 = LEAVE + j * GAP;
      const fly = ease.inOut(span(T, t0, t0 + FLY));
      const box = 1 - span(T, t0, t0 + FLY * 0.4);
      l.ring.style.strokeDashoffset = (1 - land).toFixed(3);
      // (hidden until it starts: a round cap shows even with no stroke)
      l.box.style.opacity = (land > 0 ? box : 0).toFixed(3);
      // the word sits under the bracket: from there to its line on the card
      const below = size / 2 + 6 + l.drop + l.wh / 2;
      const tx = left + l.to.x + l.ww / 2 - l.side,
        ty = top + l.to.y - below;
      l.it.at.x = lerp(at.x, tx, fly);
      l.it.at.y = lerp(at.y, ty, fly);
      l.word.style.opacity = k(T, m.at + 0.12, m.at + 0.22).toFixed(3);
      l.on = 1 - span(T, t0 + FLY * 0.7, t0 + FLY);
      const line = card.lines[j];
      line.text.style.opacity = k(T, t0 + FLY * 0.6, t0 + FLY).toFixed(3);
      const tick = ease.out(span(T, t0 + FLY * 0.8, t0 + FLY + 0.1));
      line.tick.style.strokeDashoffset = (1 - tick).toFixed(3);
      line.tick.style.opacity = tick > 0 ? "1" : "0";
    }
    // then the dish's name, at the foot of the card
    card.dish.style.opacity = k(T, DISH, DISH + 0.16).toFixed(3);

    // the shakshuka: the sauce rises in the pan, the eggs set in it
    const cook = span(T, DISH + 0.04, DISH + 0.34);
    sauce.scale.set(
      lerp(0.6, 1, ease.out(cook)),
      Math.max(0.001, ease.out(cook)),
      lerp(0.6, 1, ease.out(cook)),
    );
    sauce.visible = cook > 0;
    for (const [i, e] of eggs.entries()) {
      const p = ease.pop(
        span(T, DISH + 0.14 + i * 0.06, DISH + 0.36 + i * 0.06),
      );
      e.scale.setScalar(Math.max(0.001, p));
      e.visible = p > 0.002;
    }
    // the steam
    for (const m of steam) {
      const q = m.userData;
      const age = ((T - DISH - 0.2) * 0.9 + q.ph) % 1;
      const on = k(T, DISH + 0.2, DISH + 0.45);
      const lift = Math.max(0, age);
      m.position.set(
        PAN.x + q.x + Math.sin(q.sway + T * 2) * 0.02 * lift,
        PAN.y + 0.04 + lift * 0.42,
        PAN.z + q.z,
      );
      m.scale.setScalar(0.08 + lift * 0.22);
      m.material.opacity = on * 0.16 * Math.sin(Math.PI * clamp(lift)) ** 1.2;
    }
    // the blob's own light on the pan, while the room is still cold
    near.intensity = 0.6 * (1 - warm);

    // the blob, over the pan: lit cold, then warm; a bump as the dish lands
  };

  S.exit = () => {
    for (const l of labels) l.off();
    labels = [];
    marks = [];
  };

  return S;
}
