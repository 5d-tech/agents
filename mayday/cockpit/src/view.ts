// The view out of the windscreen. A small pinhole camera at the pilot's eye
// projects world points (feet, x east, y north, z up) onto the canvas, and
// the scene is painted back to front: sky, sun or stars, distant hills, the
// ground with its fields and towns, the airport (runway, numbers, taxiway,
// apron, hangars and lights), clouds, then the nose of the plane and the
// cockpit frame. The time of day sets the light, and a cloud ceiling turns
// the sky grey below it, fog inside it, and a white deck above it.

import {
  AIM_POINT,
  type FlightState,
  GLIDE_PATH,
  NM,
  rad,
  runwayFrame,
  type Scenario,
  seededRandom,
  type TimeOfDay,
} from "../../src/flight.ts";

/** A point in camera space: right, up, and forward from the eye. */
interface CameraPoint {
  right: number;
  up: number;
  fwd: number;
}

/** A point on the canvas. */
interface ScreenPoint {
  sx: number;
  sy: number;
}

/** A world point: x east, y north, z up, in feet. */
interface WorldPoint {
  x: number;
  y: number;
  z: number;
}

/** A colour as red, green and blue, 0 to 255. */
type Rgb = readonly [number, number, number];

/** A coloured patch of ground: a field or a town. */
interface Patch {
  corners: WorldPoint[];
  color: Rgb;
  town: boolean;
  /** Lights in a town, for dusk and night. */
  lights: WorldPoint[];
}

/** A cumulus cloud: a few puffs around a center. */
interface Cloud {
  center: WorldPoint;
  puffs: { dx: number; dz: number; r: number }[];
}

/** The scenery of one scenario, made once from its seed. */
interface Scenery {
  patches: Patch[];
  clouds: Cloud[];
  stars: { azimuth: number; elevation: number; size: number }[];
  /** Direction of the sun, degrees from north. */
  sunAzimuth: number;
  /** Which side of the runway the taxiway and apron are on. */
  side: 1 | -1;
}

/** How the world looks at one time of day. */
interface Palette {
  skyTop: string;
  skyHorizon: string;
  haze: Rgb;
  ground: Rgb;
  /** How lit the ground is, 0 to 1. */
  light: number;
  sunElevation: number | null;
  stars: boolean;
  /** Whether lights on the ground show. */
  lights: boolean;
}

const NEAR = 2;
const FIELD_OF_VIEW = 50;
const EYE_HEIGHT = 6;
/** Thickness of the cloud layer above its base, ft. */
const CLOUD_LAYER = 800;

const PALETTES = {
  day: {
    skyTop: "#3f7cc4",
    skyHorizon: "#d6e6f2",
    haze: [178, 196, 214],
    ground: [96, 128, 70],
    light: 1,
    sunElevation: 40,
    stars: false,
    lights: false,
  },
  dusk: {
    skyTop: "#2b3a67",
    skyHorizon: "#f0a868",
    haze: [196, 140, 120],
    ground: [70, 84, 56],
    light: 0.62,
    sunElevation: 3,
    stars: false,
    lights: true,
  },
  night: {
    skyTop: "#03050c",
    skyHorizon: "#18213a",
    haze: [24, 30, 46],
    ground: [14, 20, 16],
    light: 0.16,
    sunElevation: null,
    stars: true,
    lights: true,
  },
} satisfies Record<TimeOfDay, Palette>;

/** The camera for one frame. */
class Camera {
  readonly #sinH: number;
  readonly #cosH: number;
  readonly #sinP: number;
  readonly #cosP: number;
  readonly #sinR: number;
  readonly #cosR: number;
  readonly #eye: WorldPoint;
  readonly focal: number;
  readonly cx: number;
  readonly cy: number;

  constructor(flight: FlightState, width: number, height: number) {
    this.#sinH = Math.sin(rad(flight.heading));
    this.#cosH = Math.cos(rad(flight.heading));
    this.#sinP = Math.sin(rad(flight.pitch));
    this.#cosP = Math.cos(rad(flight.pitch));
    this.#sinR = Math.sin(rad(flight.bank));
    this.#cosR = Math.cos(rad(flight.bank));
    this.#eye = { x: flight.x, y: flight.y, z: flight.alt + EYE_HEIGHT };
    this.focal = width / 2 / Math.tan(rad(FIELD_OF_VIEW / 2));
    this.cx = width / 2;
    // The horizon sits above the middle: the glareshield hides the bottom.
    this.cy = height * 0.4;
  }

  /** A world direction (no translation) in camera space. */
  direction(dx: number, dy: number, dz: number): CameraPoint {
    const fwd0 = dx * this.#sinH + dy * this.#cosH;
    const right0 = dx * this.#cosH - dy * this.#sinH;
    const fwd = fwd0 * this.#cosP + dz * this.#sinP;
    const up1 = dz * this.#cosP - fwd0 * this.#sinP;
    return {
      right: right0 * this.#cosR - up1 * this.#sinR,
      up: right0 * this.#sinR + up1 * this.#cosR,
      fwd,
    };
  }

  /** A world direction from compass azimuth and elevation, in camera space. */
  sky(azimuth: number, elevation: number): CameraPoint {
    const level = Math.cos(rad(elevation));
    return this.direction(
      Math.sin(rad(azimuth)) * level,
      Math.cos(rad(azimuth)) * level,
      Math.sin(rad(elevation)),
    );
  }

  /** The level direction `offset` degrees right of the nose, in camera space. */
  level(offset: number): CameraPoint {
    return this.sky(this.heading + offset, 0);
  }

  /** The compass heading of the nose. */
  get heading(): number {
    return (Math.atan2(this.#sinH, this.#cosH) * 180) / Math.PI;
  }

  /** The eye, in world space. */
  get eye(): WorldPoint {
    return this.#eye;
  }

  /** A world point in camera space. */
  point(p: WorldPoint): CameraPoint {
    return this.direction(
      p.x - this.#eye.x,
      p.y - this.#eye.y,
      p.z - this.#eye.z,
    );
  }

  /** A camera point on the canvas; it must be in front of the eye. */
  project(p: CameraPoint): ScreenPoint {
    return {
      sx: this.cx + (this.focal * p.right) / p.fwd,
      sy: this.cy - (this.focal * p.up) / p.fwd,
    };
  }

  /** Distance from the eye to a world point, along the ground. */
  distance(p: WorldPoint): number {
    return Math.hypot(p.x - this.#eye.x, p.y - this.#eye.y);
  }
}

/** Cuts a camera-space polygon at the near plane. */
function clipNear(points: CameraPoint[]): CameraPoint[] {
  const out: CameraPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    if (!a || !b) continue;
    const aIn = a.fwd >= NEAR;
    const bIn = b.fwd >= NEAR;
    if (aIn) out.push(a);
    if (aIn !== bIn) {
      const t = (NEAR - a.fwd) / (b.fwd - a.fwd);
      out.push({
        right: a.right + (b.right - a.right) * t,
        up: a.up + (b.up - a.up) * t,
        fwd: NEAR,
      });
    }
  }
  return out;
}

/** Fills a world polygon, clipped at the near plane. */
function fillPolygon(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  corners: readonly WorldPoint[],
  color: string,
): void {
  const clipped = clipNear(corners.map((corner) => camera.point(corner)));
  if (clipped.length < 3) return;
  ctx.beginPath();
  clipped.forEach((point, index) => {
    const { sx, sy } = camera.project(point);
    if (index === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  });
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

/** A colour as CSS. */
function css([r, g, b]: Rgb, alpha = 1): string {
  return `rgba(${Math.round(r)},${Math.round(g)},${Math.round(b)},${alpha})`;
}

/** Mixes `a` toward `b` by `t`. */
function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/** Lights a colour for the time of day, then mixes in haze with distance. */
function shade(
  color: Rgb,
  distance: number,
  palette: Palette,
  visibility: number,
): string {
  const lit: Rgb = [
    color[0] * palette.light,
    color[1] * palette.light,
    color[2] * palette.light,
  ];
  return css(mix(lit, palette.haze, Math.min(0.85, distance / visibility)));
}

/** The scenery of each scenario, made once. */
const sceneryCache = new Map<number, Scenery>();

/** The fields, towns, clouds and stars of a scenario. */
function sceneryFor(scenario: Scenario): Scenery {
  const cached = sceneryCache.get(scenario.seed);
  if (cached) return cached;
  const random = seededRandom(scenario.seed ^ 0x5eed);
  const fields: Rgb[] = [
    [96, 128, 64],
    [118, 140, 72],
    [140, 128, 82],
    [84, 112, 60],
    [150, 146, 96],
    [104, 120, 74],
  ];
  const patches: Patch[] = [];
  for (let i = 0; i < 260; i++) {
    const radius = Math.sqrt(random()) * 28 * NM;
    const angle = random() * Math.PI * 2;
    const cx = radius * Math.sin(angle);
    const cy = radius * Math.cos(angle);
    const town = random() < 0.08;
    const size = (town ? 0.6 + random() : 0.25 + random() * 0.6) * NM;
    const skew = random() * Math.PI;
    const w = size * (0.6 + random() * 0.8);
    const h = size * (0.6 + random() * 0.8);
    const color = fields[Math.floor(random() * fields.length)] ?? [96, 128, 64];
    // Keep the airport clear.
    if (Math.hypot(cx, cy) < 1.2 * NM) continue;
    const corners = [
      [-w, -h],
      [w, -h],
      [w, h],
      [-w, h],
    ].map(([u = 0, v = 0]) => ({
      x: cx + u * Math.cos(skew) - v * Math.sin(skew),
      y: cy + u * Math.sin(skew) + v * Math.cos(skew),
      z: 0,
    }));
    const lights = town
      ? Array.from({ length: 40 }, () => ({
          x: cx + (random() - 0.5) * 2 * w * 0.9,
          y: cy + (random() - 0.5) * 2 * h * 0.9,
          z: 0,
        }))
      : [];
    patches.push({
      corners,
      color: town ? [150, 146, 140] : color,
      town,
      lights,
    });
  }
  const clouds: Cloud[] = Array.from({ length: 45 }, () => {
    const radius = Math.sqrt(random()) * 22 * NM;
    const angle = random() * Math.PI * 2;
    const size = 1200 + random() * 2200;
    return {
      center: {
        x: radius * Math.sin(angle),
        y: radius * Math.cos(angle),
        z: 5200 + random() * 2200,
      },
      puffs: Array.from({ length: 5 }, () => ({
        dx: (random() - 0.5) * size * 1.6,
        dz: (random() - 0.3) * size * 0.4,
        r: size * (0.45 + random() * 0.4),
      })),
    };
  });
  // Many stars: only a slice of the sky is in view at a time.
  const stars = Array.from({ length: 900 }, () => ({
    azimuth: random() * 360,
    elevation: 2 + random() ** 1.6 * 60,
    size: 0.6 + random() * 1.3,
  }));
  const scenery: Scenery = {
    patches,
    clouds,
    stars,
    sunAzimuth: random() * 360,
    side: random() < 0.5 ? 1 : -1,
  };
  sceneryCache.set(scenario.seed, scenery);
  return scenery;
}

/** A point at `along` past the threshold and `lateral` right of the centerline. */
function onRunway(
  scenario: Scenario,
  along: number,
  lateral: number,
  z = 0,
): WorldPoint {
  const r = rad(scenario.runwayHeading);
  return {
    x: along * Math.sin(r) + lateral * Math.cos(r),
    y: along * Math.cos(r) - lateral * Math.sin(r),
    z,
  };
}

/** A rectangle in runway coordinates, from `a0` to `a1` along and `l0` to `l1` across. */
function runwayRect(
  scenario: Scenario,
  a0: number,
  a1: number,
  l0: number,
  l1: number,
): WorldPoint[] {
  return [
    onRunway(scenario, a0, l0),
    onRunway(scenario, a1, l0),
    onRunway(scenario, a1, l1),
    onRunway(scenario, a0, l1),
  ];
}

/** The colours of the four PAPI lights, outermost first. */
export function papiLights(
  scenario: Scenario,
  flight: FlightState,
): ("white" | "red")[] {
  const frame = runwayFrame(scenario, flight.x, flight.y);
  const distance = Math.max(1, AIM_POINT - frame.along);
  const angle = (Math.atan2(flight.alt + EYE_HEIGHT, distance) * 180) / Math.PI;
  const offset = angle - GLIDE_PATH;
  return [0.5, 0.17, -0.17, -0.5].map((threshold) =>
    offset > threshold ? "white" : "red",
  );
}

/** Draws a light: a dot that stays visible however far away. */
function drawLight(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  point: WorldPoint,
  color: string,
  size: number,
  glow = false,
): void {
  const local = camera.point(point);
  if (local.fwd < NEAR) return;
  const { sx, sy } = camera.project(local);
  const radius = Math.max(1, Math.min(6, (size * camera.focal) / local.fwd));
  ctx.beginPath();
  ctx.arc(sx, sy, radius, 0, Math.PI * 2);
  ctx.fillStyle = color;
  if (glow) {
    ctx.shadowColor = color;
    ctx.shadowBlur = 6;
  }
  ctx.fill();
  if (glow) ctx.shadowBlur = 0;
}

/** Where the horizon is on the canvas, and which way the ground lies. */
interface Horizon {
  first: ScreenPoint;
  ux: number;
  uy: number;
  /** Unit vector from the horizon toward the ground. */
  nx: number;
  ny: number;
}

/** The horizon line, or undefined when it is out of view. */
function horizonOf(camera: Camera): Horizon | undefined {
  const left = camera.level(-60);
  const right = camera.level(60);
  if (left.fwd <= 0.05 || right.fwd <= 0.05) return undefined;
  const first = camera.project(left);
  const last = camera.project(right);
  const length = Math.hypot(last.sx - first.sx, last.sy - first.sy) || 1;
  const ux = (last.sx - first.sx) / length;
  const uy = (last.sy - first.sy) / length;
  const down = camera.direction(0, 0, -1);
  const below =
    down.fwd > 0.05
      ? camera.project(down)
      : { sx: first.sx - uy * 1000, sy: first.sy + ux * 1000 };
  const side = Math.sign(
    (below.sx - first.sx) * -uy + (below.sy - first.sy) * ux,
  );
  return { first, ux, uy, nx: -uy * side, ny: ux * side };
}

/** Fills everything on the ground side of the horizon with `fill`. */
function fillBelowHorizon(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  width: number,
  height: number,
  fill: (horizon: Horizon) => string | CanvasGradient,
): void {
  const horizon = horizonOf(camera);
  if (!horizon) {
    // Looking steeply up or down.
    if (camera.direction(0, 0, -1).fwd > 0) {
      ctx.fillStyle = fill({
        first: { sx: width / 2, sy: -height },
        ux: 1,
        uy: 0,
        nx: 0,
        ny: 1,
      });
      ctx.fillRect(0, 0, width, height);
    }
    return;
  }
  const { first, ux, uy, nx, ny } = horizon;
  const far = (width + height) * 4;
  ctx.beginPath();
  ctx.moveTo(first.sx - ux * far, first.sy - uy * far);
  ctx.lineTo(first.sx + ux * far, first.sy + uy * far);
  ctx.lineTo(first.sx + ux * far + nx * far, first.sy + uy * far + ny * far);
  ctx.lineTo(first.sx - ux * far + nx * far, first.sy - uy * far + ny * far);
  ctx.closePath();
  ctx.fillStyle = fill(horizon);
  ctx.fill();
}

/** Draws the sky, with the sun or the stars. */
function drawSky(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  width: number,
  height: number,
  palette: Palette,
  scenery: Scenery,
  overcast: boolean,
): void {
  const sky = ctx.createLinearGradient(0, 0, 0, height * 0.6);
  if (overcast) {
    const grey: Rgb = [
      150 * palette.light + 20,
      158 * palette.light + 22,
      168 * palette.light + 26,
    ];
    sky.addColorStop(0, css(mix(grey, [0, 0, 0], 0.25)));
    sky.addColorStop(1, css(grey));
  } else {
    sky.addColorStop(0, palette.skyTop);
    sky.addColorStop(1, palette.skyHorizon);
  }
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, width, height);
  if (overcast) return;
  if (palette.stars)
    for (const star of scenery.stars) {
      const local = camera.sky(star.azimuth, star.elevation);
      if (local.fwd <= 0.05) continue;
      const { sx, sy } = camera.project(local);
      ctx.fillStyle = "rgba(255,255,240,0.85)";
      ctx.fillRect(sx, sy, star.size, star.size);
    }
  if (palette.sunElevation !== null) {
    const local = camera.sky(scenery.sunAzimuth, palette.sunElevation);
    if (local.fwd > 0.05) {
      const { sx, sy } = camera.project(local);
      const dusk = palette.sunElevation < 10;
      const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, width * 0.25);
      glow.addColorStop(
        0,
        dusk ? "rgba(255,200,140,0.9)" : "rgba(255,255,235,0.95)",
      );
      glow.addColorStop(
        0.08,
        dusk ? "rgba(255,170,100,0.55)" : "rgba(255,250,220,0.5)",
      );
      glow.addColorStop(1, "rgba(255,240,200,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, width, height);
      ctx.beginPath();
      ctx.arc(sx, sy, width * 0.018, 0, Math.PI * 2);
      ctx.fillStyle = dusk ? "#ffd2a0" : "#fffef2";
      ctx.fill();
    }
  }
}

/** Distant hills along the horizon, fixed to the compass. */
function drawHills(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  scenario: Scenario,
  palette: Palette,
): void {
  const random = seededRandom(scenario.seed ^ 0x4111);
  const phases = [random(), random(), random()].map((p) => p * Math.PI * 2);
  const heightAt = (azimuth: number) => {
    const a = rad(azimuth);
    const [p0 = 0, p1 = 0, p2 = 0] = phases;
    return (
      700 +
      450 * Math.sin(a * 3 + p0) +
      300 * Math.sin(a * 7 + p1) +
      150 * Math.sin(a * 13 + p2)
    );
  };
  const distance = 26 * NM;
  const eye = camera.eye;
  const tops: WorldPoint[] = [];
  const bases: WorldPoint[] = [];
  const start = Math.floor((camera.heading - 80) / 2) * 2;
  for (let azimuth = start; azimuth <= start + 160; azimuth += 2) {
    const x = eye.x + distance * Math.sin(rad(azimuth));
    const y = eye.y + distance * Math.cos(rad(azimuth));
    tops.push({ x, y, z: Math.max(0, heightAt(azimuth)) });
    bases.push({ x, y, z: 0 });
  }
  const color = mix(
    [palette.ground[0] * 0.8, palette.ground[1] * 0.85, palette.ground[2]],
    palette.haze,
    0.55,
  );
  fillPolygon(ctx, camera, [...tops, ...bases.reverse()], css(color));
}

/** Draws the ground: the base colour, then fields and towns. */
function drawGround(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  width: number,
  height: number,
  palette: Palette,
  scenery: Scenery,
  visibility: number,
): void {
  fillBelowHorizon(ctx, camera, width, height, ({ first, nx, ny }) => {
    const gradient = ctx.createLinearGradient(
      first.sx,
      first.sy,
      first.sx + nx * height,
      first.sy + ny * height,
    );
    gradient.addColorStop(0, css(palette.haze));
    gradient.addColorStop(
      0.06,
      shade(palette.ground, visibility * 0.5, palette, visibility),
    );
    gradient.addColorStop(1, shade(palette.ground, 0, palette, visibility));
    return gradient;
  });
  const visible = scenery.patches
    .map((patch) => ({
      patch,
      distance: camera.distance(patch.corners[0] ?? { x: 0, y: 0, z: 0 }),
    }))
    .filter((item) => item.distance < Math.min(30 * NM, visibility * 1.2))
    .sort((a, b) => b.distance - a.distance);
  for (const { patch, distance } of visible)
    fillPolygon(
      ctx,
      camera,
      patch.corners,
      shade(patch.color, distance, palette, visibility),
    );
  if (palette.lights)
    for (const { patch, distance } of visible) {
      if (!patch.town || distance > visibility) continue;
      for (const light of patch.lights)
        drawLight(ctx, camera, light, "rgba(255,214,140,0.9)", 2);
    }
}

/** Seven-segment strokes for a runway number, as [u0, u1, v0, v1] in a
 * 40 by 150 ft cell, u across and v along the runway. */
const SEGMENTS = new Map([
  ["a", [-20, 20, 138, 150]],
  ["b", [8, 20, 75, 150]],
  ["c", [8, 20, 0, 75]],
  ["d", [-20, 20, 0, 12]],
  ["e", [-20, -8, 0, 75]],
  ["f", [-20, -8, 75, 150]],
  ["g", [-20, 20, 69, 81]],
]);

/** Which segments light up for each digit. */
const DIGITS = [
  "abcdef",
  "bc",
  "abged",
  "abgcd",
  "fgbc",
  "afgcd",
  "afgedc",
  "abc",
  "abcdefg",
  "abcdfg",
];

/** Paints the runway number in seven-segment digits past the threshold. */
function drawRunwayNumber(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  scenario: Scenario,
  color: string,
): void {
  const digits = scenario.runway.split("").map(Number);
  const start = -((digits.length - 1) * 60) / 2;
  digits.forEach((digit, index) => {
    const lateral = start + index * 60;
    for (const name of DIGITS[digit] ?? "") {
      const [u0 = 0, u1 = 0, v0 = 0, v1 = 0] = SEGMENTS.get(name) ?? [];
      fillPolygon(
        ctx,
        camera,
        runwayRect(scenario, 220 + v0, 220 + v1, lateral + u0, lateral + u1),
        color,
      );
    }
  });
}

/** Draws a box (a hangar) in runway coordinates. */
function drawBox(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  scenario: Scenario,
  along: number,
  lateral: number,
  size: { length: number; width: number; height: number },
  colors: { wall: string; roof: string },
): void {
  const { length, width, height } = size;
  const corner = (a: number, l: number, z: number) =>
    onRunway(scenario, along + a, lateral + l, z);
  const walls = [
    [
      corner(0, 0, 0),
      corner(length, 0, 0),
      corner(length, 0, height),
      corner(0, 0, height),
    ],
    [
      corner(length, 0, 0),
      corner(length, width, 0),
      corner(length, width, height),
      corner(length, 0, height),
    ],
    [
      corner(length, width, 0),
      corner(0, width, 0),
      corner(0, width, height),
      corner(length, width, height),
    ],
    [
      corner(0, width, 0),
      corner(0, 0, 0),
      corner(0, 0, height),
      corner(0, width, height),
    ],
  ];
  const centerOf = (wall: WorldPoint[]) => ({
    x: wall.reduce((sum, p) => sum + p.x, 0) / wall.length,
    y: wall.reduce((sum, p) => sum + p.y, 0) / wall.length,
    z: 0,
  });
  walls
    .sort((a, b) => camera.distance(centerOf(b)) - camera.distance(centerOf(a)))
    .forEach((wall) => {
      fillPolygon(ctx, camera, wall, colors.wall);
    });
  fillPolygon(
    ctx,
    camera,
    [
      corner(0, 0, height),
      corner(length, 0, height),
      corner(length, width, height),
      corner(0, width, height),
    ],
    colors.roof,
  );
}

/** The runway, its markings, the taxiway, apron and hangars, and the lights. */
function drawAirport(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  scenario: Scenario,
  flight: FlightState,
  palette: Palette,
  scenery: Scenery,
  visibility: number,
): void {
  const length = scenario.runwayLength;
  const half = scenario.runwayWidth / 2;
  const distance = camera.distance(onRunway(scenario, length / 2, 0));
  if (distance > Math.min(30 * NM, visibility * 1.3)) return;
  const tone = (color: Rgb) => shade(color, distance, palette, visibility);
  const side = scenery.side;
  const taxi = side * (half + 350);
  // Mown grass around the runway, the runway, the taxiway and the apron.
  fillPolygon(
    ctx,
    camera,
    runwayRect(scenario, -600, length + 600, -half - 600, half + 600),
    tone([92, 124, 66]),
  );
  fillPolygon(
    ctx,
    camera,
    runwayRect(scenario, 0, length, -half, half),
    tone([62, 64, 68]),
  );
  fillPolygon(
    ctx,
    camera,
    runwayRect(scenario, 150, length - 150, taxi - 20, taxi + 20),
    tone([78, 80, 84]),
  );
  for (const along of [300, length / 2, length - 300])
    fillPolygon(
      ctx,
      camera,
      runwayRect(
        scenario,
        along - 20,
        along + 20,
        side > 0 ? half : taxi,
        side > 0 ? taxi : -half,
      ),
      tone([78, 80, 84]),
    );
  const apron = side * (half + 380);
  const apronFar = side * (half + 900);
  fillPolygon(
    ctx,
    camera,
    runwayRect(
      scenario,
      length / 2 - 700,
      length / 2 + 700,
      Math.min(apron, apronFar),
      Math.max(apron, apronFar),
    ),
    tone([96, 98, 100]),
  );
  if (distance < 10 * NM) {
    const white = tone([235, 235, 235]);
    for (let i = 0; i < 8; i++) {
      const l0 = -half + 6 + i * 11.5;
      const offset = i >= 4 ? 4 : 0;
      fillPolygon(
        ctx,
        camera,
        runwayRect(scenario, 20, 170, l0 + offset, l0 + offset + 6),
        white,
      );
    }
    drawRunwayNumber(ctx, camera, scenario, white);
    fillPolygon(
      ctx,
      camera,
      runwayRect(scenario, AIM_POINT - 75, AIM_POINT + 75, -24, -12),
      white,
    );
    fillPolygon(
      ctx,
      camera,
      runwayRect(scenario, AIM_POINT - 75, AIM_POINT + 75, 12, 24),
      white,
    );
    for (let along = 450; along < length - 200; along += 200)
      fillPolygon(
        ctx,
        camera,
        runwayRect(scenario, along, along + 120, -1.5, 1.5),
        white,
      );
    fillPolygon(
      ctx,
      camera,
      runwayRect(scenario, 0, length, -half, -half + 3),
      white,
    );
    fillPolygon(
      ctx,
      camera,
      runwayRect(scenario, 0, length, half - 3, half),
      white,
    );
    fillPolygon(
      ctx,
      camera,
      runwayRect(scenario, 150, length - 150, taxi - 1, taxi + 1),
      tone([220, 190, 60]),
    );
    // Hangars on the far side of the apron.
    for (let i = 0; i < 3; i++)
      drawBox(
        ctx,
        camera,
        scenario,
        length / 2 - 600 + i * 420,
        side > 0 ? apronFar - 120 : apronFar,
        { length: 300, width: 120, height: 35 + i * 6 },
        { wall: tone([168, 172, 178]), roof: tone([120, 126, 134]) },
      );
  }
  const glow = palette.lights;
  // Approach lights, a crossbar, and the green threshold.
  for (let along = -2400; along <= -100; along += 100)
    drawLight(ctx, camera, onRunway(scenario, along, 0), "#fff7d6", 6, glow);
  for (let lateral = -50; lateral <= 50; lateral += 10)
    drawLight(
      ctx,
      camera,
      onRunway(scenario, -1000, lateral),
      "#fff7d6",
      5,
      glow,
    );
  for (let lateral = -half; lateral <= half; lateral += 10)
    drawLight(ctx, camera, onRunway(scenario, 0, lateral), "#5dff8a", 4, glow);
  if (palette.lights) {
    for (let along = 200; along < length; along += 200) {
      drawLight(
        ctx,
        camera,
        onRunway(scenario, along, -half - 5),
        "#fffbe8",
        3,
      );
      drawLight(ctx, camera, onRunway(scenario, along, half + 5), "#fffbe8", 3);
      drawLight(
        ctx,
        camera,
        onRunway(scenario, along, taxi + 25),
        "#5a7dff",
        2,
      );
      drawLight(
        ctx,
        camera,
        onRunway(scenario, along, taxi - 25),
        "#5a7dff",
        2,
      );
    }
    for (let lateral = -half; lateral <= half; lateral += 10)
      drawLight(ctx, camera, onRunway(scenario, length, lateral), "#ff4040", 3);
    for (let i = 0; i < 4; i++)
      drawLight(
        ctx,
        camera,
        onRunway(scenario, length / 2 - 500 + i * 330, apronFar),
        "#ffd890",
        5,
        true,
      );
  }
  // The PAPI, left of the runway at the aim point.
  papiLights(scenario, flight).forEach((color, index) => {
    const lateral = -half - 60 - (3 - index) * 30;
    drawLight(
      ctx,
      camera,
      onRunway(scenario, AIM_POINT, lateral),
      color === "white" ? "#ffffff" : "#ff3030",
      9,
      true,
    );
  });
}

/** Draws the cumulus clouds, far ones first. */
function drawClouds(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  scenery: Scenery,
  palette: Palette,
): void {
  const base: Rgb =
    palette.sunElevation !== null && palette.sunElevation < 10
      ? [250, 196, 176]
      : [250, 252, 255];
  const sorted = scenery.clouds
    .map((cloud) => ({ cloud, distance: camera.distance(cloud.center) }))
    .filter((item) => item.distance < 24 * NM)
    .sort((a, b) => b.distance - a.distance);
  for (const { cloud, distance } of sorted) {
    const fade = Math.max(0.15, 1 - distance / (24 * NM));
    for (const puff of cloud.puffs) {
      const local = camera.point({
        x: cloud.center.x + puff.dx,
        y: cloud.center.y,
        z: cloud.center.z + puff.dz,
      });
      if (local.fwd < puff.r) continue;
      const { sx, sy } = camera.project(local);
      const r = (camera.focal * puff.r) / local.fwd;
      const gradient = ctx.createRadialGradient(
        sx,
        sy - r * 0.3,
        r * 0.1,
        sx,
        sy,
        r,
      );
      gradient.addColorStop(0, css(base, 0.95 * fade));
      gradient.addColorStop(
        0.7,
        css(mix(base, palette.haze, 0.3), 0.75 * fade),
      );
      gradient.addColorStop(1, css(palette.haze, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.ellipse(sx, sy, r, r * 0.62, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** The top of a cloud layer seen from above: a white deck to the horizon. */
function drawCloudDeck(
  ctx: CanvasRenderingContext2D,
  camera: Camera,
  width: number,
  height: number,
  palette: Palette,
): void {
  const deck: Rgb = [
    235 * palette.light + 12,
    238 * palette.light + 14,
    244 * palette.light + 18,
  ];
  fillBelowHorizon(ctx, camera, width, height, ({ first, nx, ny }) => {
    const gradient = ctx.createLinearGradient(
      first.sx,
      first.sy,
      first.sx + nx * height,
      first.sy + ny * height,
    );
    gradient.addColorStop(0, css(mix(deck, palette.haze, 0.4)));
    gradient.addColorStop(1, css(deck));
    return gradient;
  });
}

/** The nose of the plane, the propeller, and the cockpit frame. */
function drawCockpit(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  propeller: "spinning" | "stopped",
): void {
  // The cowling: a low hump above the glareshield, below where the runway
  // sits on a good approach.
  const top = height * 0.785;
  const cowl = ctx.createLinearGradient(0, top, 0, height * 0.88);
  cowl.addColorStop(0, "#d4d7dc");
  cowl.addColorStop(1, "#5d6268");
  ctx.fillStyle = cowl;
  ctx.beginPath();
  ctx.moveTo(width * 0.28, height);
  ctx.bezierCurveTo(
    width * 0.34,
    top + height * 0.02,
    width * 0.42,
    top,
    width / 2,
    top,
  );
  ctx.bezierCurveTo(
    width * 0.58,
    top,
    width * 0.66,
    top + height * 0.02,
    width * 0.72,
    height,
  );
  ctx.closePath();
  ctx.fill();
  const hubX = width / 2;
  const hubY = top + height * 0.035;
  if (propeller === "spinning") {
    // A faint disc: the propeller turning too fast to see.
    const disc = ctx.createRadialGradient(
      hubX,
      hubY,
      width * 0.02,
      hubX,
      hubY,
      width * 0.28,
    );
    disc.addColorStop(0, "rgba(30,30,30,0.06)");
    disc.addColorStop(0.92, "rgba(30,30,30,0.035)");
    disc.addColorStop(1, "rgba(30,30,30,0)");
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(hubX, hubY, width * 0.28, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // A stopped blade, still and black, low and to one side.
    ctx.save();
    ctx.translate(hubX, hubY);
    ctx.rotate(0.22);
    ctx.fillStyle = "#151719";
    ctx.beginPath();
    ctx.ellipse(0, 0, width * 0.16, width * 0.007, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.fillStyle = "#16181b";
  // Glareshield.
  ctx.beginPath();
  ctx.moveTo(0, height);
  ctx.lineTo(0, height * 0.86);
  ctx.quadraticCurveTo(width / 2, height * 0.8, width, height * 0.86);
  ctx.lineTo(width, height);
  ctx.closePath();
  ctx.fill();
  // Window posts and the top of the frame.
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(width * 0.05, 0);
  ctx.lineTo(width * 0.02, height * 0.87);
  ctx.lineTo(0, height * 0.87);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(width, 0);
  ctx.lineTo(width * 0.95, 0);
  ctx.lineTo(width * 0.98, height * 0.87);
  ctx.lineTo(width, height * 0.87);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(0, 0, width, height * 0.025);
}

/** Draws the whole view for one frame. */
export function drawView(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scenario: Scenario,
  flight: FlightState,
  engineRunning: boolean,
): void {
  const camera = new Camera(flight, width, height);
  const palette = PALETTES[scenario.conditions.time];
  const scenery = sceneryFor(scenario);
  const ceiling = scenario.conditions.ceiling;
  const above = ceiling !== null && flight.alt > ceiling + CLOUD_LAYER;
  const inside = ceiling !== null && flight.alt > ceiling && !above;
  // Under a low ceiling the air is murky; the airport shows only close in.
  const visibility = ceiling === null ? 40 * NM : 10 * NM;

  drawSky(
    ctx,
    camera,
    width,
    height,
    palette,
    scenery,
    ceiling !== null && !above,
  );
  if (above) drawCloudDeck(ctx, camera, width, height, palette);
  else {
    if (ceiling === null) drawHills(ctx, camera, scenario, palette);
    drawGround(ctx, camera, width, height, palette, scenery, visibility);
    drawAirport(ctx, camera, scenario, flight, palette, scenery, visibility);
  }
  if (ceiling === null && !palette.stars)
    drawClouds(ctx, camera, scenery, palette);
  if (inside && ceiling !== null) {
    // Inside the cloud: grey fog, thinning toward the base.
    const depth = Math.min(1, (flight.alt - ceiling) / 120);
    const fog: Rgb = [
      200 * palette.light + 20,
      204 * palette.light + 22,
      210 * palette.light + 26,
    ];
    ctx.fillStyle = css(fog, 0.55 + 0.42 * depth);
    ctx.fillRect(0, 0, width, height);
  }
  drawCockpit(ctx, width, height, engineRunning ? "spinning" : "stopped");
}
