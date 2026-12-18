// morphy's orb: a ball of liquid chrome. At rest it floats at the top of the
// rail and its surface ripples slowly. While the agent works it wakes up: the
// surface flows faster, the glow brightens, and it leaves the rail to roam
// over the canvas. Each change to the screen, it flies to and zaps in with a
// laser. When the agent is done it floats home.
//
// One fragment shader draws it: a ray-marched sphere whose surface is pushed
// in and out by moving waves, reflecting a made-up studio (soft lights above,
// a bright horizon, a soft tint that runs from pink into blue). The glow
// drifts between the two. Without WebGL the orb is a CSS gradient that
// pulses.

import { native } from "./screen-scope.ts";

/** The orb's radius in CSS pixels. */
const RADIUS = 54;
/** How fast the orb wakes up and calms down, per second. */
const EASE = 1.6;

const VERTEX = `
attribute vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }
`;

const FRAGMENT = `
precision highp float;
uniform vec2 resolution;
uniform vec2 center;
uniform float radius;
uniform float time;
uniform float energy;
// How far the surface has flowed: accumulated each frame from its speed,
// so a change of speed (a poke, the agent starting work) never jumps it.
uniform float flow;
// How the person has turned the orb: applied to the surface's pattern, so
// the studio's lights stay where they are while the chrome turns.
uniform mat3 turn;
// Where the person poked it (a point on the unit sphere), and how long ago.
uniform vec3 poke;
uniform float pokeAge;
const vec3 pink = vec3(0.95, 0.42, 0.72);
const vec3 blue = vec3(0.1, 0.72, 0.95);

float field(vec3 p) {
  float t = flow;
  vec3 r = turn * p;
  // Channels carved along the zero lines of waves on warped space: the
  // outline stays round and the grooves flow like liquid.
  vec3 q = r + 0.4 * vec3(
    sin(r.y * 2.3 + t),
    sin(r.z * 2.1 - t * 0.8),
    sin(r.x * 2.5 + t * 0.6));
  float waves = sin(q.x * 3.6) * sin(q.y * 3.9)
    + 0.8 * sin(q.z * 3.4 + q.x * 1.3)
    + 0.6 * sin(dot(q, vec3(1.7, -2.3, 1.1)) * 2.2 + t * 1.3);
  float channel = smoothstep(0.5, 0.0, abs(waves));
  // A poke behaves like cornstarch in water: it resists, gives way slowly,
  // then oozes back with a slow, heavy slosh, the dent spreading as it
  // relaxes and a ring rippling out from the spot.
  vec3 off = normalize(p) - poke;
  float spot = dot(off, off);
  float yielded = 1.0 - exp(-pokeAge * 6.0);
  float slosh = exp(-pokeAge * 0.75) * cos(pokeAge * 3.4);
  float spread = mix(4.0, 2.0, smoothstep(0.0, 2.5, pokeAge));
  float ring = 0.22 * yielded * exp(-pokeAge * 1.0)
    * sin(sqrt(spot) * 10.0 - pokeAge * 5.0) * exp(-spot * 1.5);
  float press = yielded * slosh * exp(-spot * spread) + ring;
  return length(p) - 1.0 + (0.1 + energy * 0.05) * channel + 0.4 * press;
}

vec3 normalAt(vec3 p) {
  vec2 e = vec2(0.002, -0.002);
  return normalize(
    e.xyy * field(p + e.xyy) + e.yyx * field(p + e.yyx) +
    e.yxy * field(p + e.yxy) + e.xxx * field(p + e.xxx));
}

vec3 studio(vec3 d) {
  vec3 color = mix(vec3(0.04, 0.04, 0.05), vec3(0.42, 0.43, 0.46), smoothstep(-0.9, 0.9, d.y));
  color += vec3(1.0) * smoothstep(0.6, 0.92, d.y) * 1.3;
  float upper = smoothstep(-0.35, 0.2, d.y);
  color += vec3(1.0) * smoothstep(0.09, 0.0, abs(d.x - 0.55)) * upper;
  color += vec3(0.9, 0.95, 1.0) * smoothstep(0.06, 0.0, abs(d.x + 0.35)) * upper * 0.8;
  color += vec3(0.28, 0.22, 0.2) * smoothstep(-0.4, -0.9, d.y);
  // A soft tint all round that runs from pink into blue, so the two colors
  // blend across the surface instead of sitting on opposite sides.
  float blend = 0.5 + 0.5 * sin(d.x * 1.8 + d.y * 1.2 + time * 0.25);
  color += mix(pink, blue, blend) * (0.07 + 0.28 * smoothstep(-0.2, 0.9, abs(d.x)) * smoothstep(-0.6, 0.3, d.y));
  return color;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - center) / radius;
  vec3 origin = vec3(0.0, 0.0, 3.2);
  vec3 ray = normalize(vec3(uv * 0.527, -1.6));
  float travelled = 0.0;
  bool hit = false;
  for (int i = 0; i < 96; i++) {
    float d = field(origin + ray * travelled);
    if (d < 0.001) { hit = true; break; }
    travelled += d * 0.45;
    if (travelled > 6.0) break;
  }
  vec3 glowColor = mix(pink, blue, 0.5 + 0.3 * sin(time * 0.6)) * 0.85;
  if (hit) {
    vec3 p = origin + ray * travelled;
    vec3 n = normalAt(p);
    float fresnel = pow(1.0 - max(dot(n, -ray), 0.0), 3.0);
    vec3 color = studio(reflect(ray, n)) * (0.8 + 0.3 * fresnel);
    // Hollows between the waves catch less light.
    color *= 0.45 + 0.55 * smoothstep(0.1, -0.02, length(p) - 1.0);
    color += glowColor * fresnel * (0.2 + 0.5 * energy);
    gl_FragColor = vec4(color, 1.0);
  } else {
    // The glow falls off with the ray's distance from the orb.
    float miss = length(cross(ray, origin)) - 1.0;
    float glow = exp(-max(miss, 0.0) * 4.0) * (0.25 + 0.5 * energy);
    // Gone before the edge of the orb's canvas (2.4 radii from the middle).
    glow *= smoothstep(2.35, 1.5, length(uv));
    gl_FragColor = vec4(glowColor * glow, glow);
  }
}
`;

/** A point on the page, in CSS pixels. */
type Point = { x: number; y: number };

/** Where the orb rests, and how big it is there. */
type Resting = { point: Point; scale: number };

/** An element the orb shoots: one that `vanish`es (it is replaced or
 * removed), or one that only flashes (it gets new children). */
export type ZapTarget = { element: Element; vanish: boolean };

/** What the canvas does with the orb. */
export type Orb = {
  setBusy(busy: boolean): void;
  /** Shoots the targets. Resolves when the hits land and the change should
   * go in; undefined when the orb cannot shoot (no WebGL, reduced motion). */
  zap(targets: readonly ZapTarget[]): Promise<void> | undefined;
};

/** One laser beam from the orb to an element. */
type Beam = {
  element: HTMLElement;
  target: ZapTarget;
  started: number;
  end: Point;
  hit: boolean;
  /** Lets the change go in; called when the beam has done its work. */
  land: () => void;
};

/** Seconds from the zap until the beam starts, while the orb turns to it. */
const AIM = 0.18;
/** Seconds the beam takes to reach its target. */
const REACH = 0.1;
/** Seconds from the zap until the change goes in. */
const LAND = 0.55;
/** How long a poke takes to settle, in seconds. */
const DENT_SECONDS = 6;
/** How far the pointer moves before a press is a drag, in pixels. */
const DRAG_PIXELS = 8;
/** The spin after a drag comes from how the hand moved in its last this
 * many milliseconds; a hand that stopped longer ago leaves no spin. */
const FLICK_MS = 100;
/** The fastest spin a flick leaves, in radians a second. */
const MAX_SPIN = 6;
/** A flick slower than this leaves no spin (about 100 pixels a second). */
const MIN_SPIN = 1.2;
/** Radians the orb turns per pixel dragged. */
const TURN_PER_PIXEL = 0.012;

/** The pointer while it is down on the orb: where it started and was last,
 * whether it moved far enough to be a drag, and its recent moves (when,
 * and how far they turned the orb). */
type Hand = {
  id: number;
  start: Point;
  last: Point;
  dragged: boolean;
  moves: { at: number; across: number; down: number }[];
};

/** `value` held within ±`limit`. */
function clamp(value: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, value));
}

/** A 3×3 matrix, row by row. */
type Matrix = readonly number[];

const IDENTITY: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function multiply(a: Matrix, b: Matrix): Matrix {
  return Array.from({ length: 9 }, (_, index) => {
    const row = Math.floor(index / 3);
    const column = index % 3;
    return (
      (a[row * 3] ?? 0) * (b[column] ?? 0) +
      (a[row * 3 + 1] ?? 0) * (b[3 + column] ?? 0) +
      (a[row * 3 + 2] ?? 0) * (b[6 + column] ?? 0)
    );
  });
}

/** The matrix column by column, as WebGL reads it. */
function columns(m: Matrix): Float32Array {
  return new Float32Array([0, 3, 6, 1, 4, 7, 2, 5, 8].map((i) => m[i] ?? 0));
}

/**
 * The orb's turn after a drag of `across` radians to the right and `down`
 * radians down. The surface is drawn by sampling the pattern at `turn * p`,
 * so moving a point of the surface by a rotation R takes `turn * R⁻¹`.
 */
function turned(turn: Matrix, across: number, down: number): Matrix {
  const ca = Math.cos(across);
  const sa = Math.sin(across);
  const cd = Math.cos(down);
  const sd = Math.sin(down);
  // Inverses of the rotations about y (to the right) and x (downwards).
  const backAcross: Matrix = [ca, 0, -sa, 0, 1, 0, sa, 0, ca];
  const backDown: Matrix = [1, 0, 0, 0, cd, sd, 0, -sd, cd];
  return multiply(multiply(turn, backAcross), backDown);
}

/** Seconds from the zap until the beam is gone. */
const GONE = 0.85;
/** The longest a change waits for the orb, when frames stop (a hidden tab). */
const WAIT_MS = 1500;

/**
 * Draws the orb. It rests at the centre of `home`; while working it roams
 * over `area`, and it shoots changes into the page. The orb is drawn in its
 * own small canvas that moves over the page, so a bigger window costs
 * nothing more to draw.
 */
export function installOrb(home: HTMLElement, area: HTMLElement): Orb {
  const canvas = document.createElement("canvas");
  canvas.className = "orb-canvas";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true });
  const program = gl ? link(gl) : undefined;
  if (!gl || !program) {
    canvas.remove();
    home.classList.add("orb-plain");
    // A click squashes the plain ball, and it springs back.
    home.addEventListener("click", () => {
      home.classList.remove("orb-poked");
      void home.offsetWidth;
      home.classList.add("orb-poked");
    });
    return {
      setBusy: (busy) => home.classList.toggle("orb-busy", busy),
      zap: () => undefined,
    };
  }

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW,
  );
  const corner = gl.getAttribLocation(program, "corner");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const resolution = uniform("resolution");
  const center = uniform("center");
  const radius = uniform("radius");
  const time = uniform("time");
  const energy = uniform("energy");
  const flowUniform = uniform("flow");
  /** How far the surface has flowed. */
  let flow = 0;
  const turnUniform = uniform("turn");
  const pokeUniform = uniform("poke");
  const pokeAgeUniform = uniform("pokeAge");

  // The person's hand: a round target over the orb that takes the pointer.
  const touch = document.createElement("div");
  touch.className = "orb-touch";
  touch.setAttribute("aria-hidden", "true");
  document.body.append(touch);
  /** The orb's turn, as a 3×3 rotation, row by row. */
  let turn = IDENTITY;
  /** How fast it spins after a drag, in radians a second. */
  const spin: Point = { x: 0, y: 0 };
  /** The last poke: where, and when. */
  let poked: { at: number; where: [number, number, number] } | undefined;
  /** The pointer, while it is down on the orb. */
  let hand: Hand | undefined;

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let busy = false;
  let level = 0;
  let charge = 0;
  let wander = 0;
  let last = 0;
  let frames = 0;
  let scale = 0;
  let position: Point | undefined;
  const velocity: Point = { x: 0, y: 0 };
  const beams: Beam[] = [];
  /** Where the orb goes to take a shot, and until when. */
  let focus: { point: Point; until: number } | undefined;

  const frame = (now: number) => {
    native.requestAnimationFrame(frame);
    // A screen script can clear the page around the stage; the orb puts
    // its canvas and its hand target back, or it could not be poked.
    if (!canvas.isConnected) document.body.append(canvas);
    if (!touch.isConnected) document.body.append(touch);
    const seconds = now / 1000;
    const step = Math.min(0.05, last ? seconds - last : 0);
    last = seconds;
    const roaming = busy && !still;
    level += ((busy ? 1 : 0) - level) * Math.min(1, step * EASE);
    charge = Math.max(0, charge - step * 1.5);
    if (!still) flow += step * (0.3 + (level + charge) * 1.1);
    if (roaming) wander += step;
    if (focus && seconds > focus.until) focus = undefined;

    // Where the orb is heading: a shot, home, or a slow path over the area.
    const rest = restingPlace(home, area);
    const room = area.getBoundingClientRect();
    const margin = RADIUS * 1.6;
    const target = focus
      ? focus.point
      : roaming
        ? {
            x:
              room.left +
              margin +
              (room.width - 2 * margin) *
                (0.5 +
                  0.5 * Math.sin(wander * 0.37) * Math.cos(wander * 0.21 + 1)),
            y:
              room.top +
              margin +
              (room.height - 2 * margin) *
                (0.5 + 0.45 * Math.sin(wander * 0.29 + 2)),
          }
        : rest.point;
    // A soft spring: it floats toward the target and overshoots a little.
    // While the person holds it, it stays where it is.
    position ??= { ...target };
    if (hand) {
      velocity.x = 0;
      velocity.y = 0;
      target.x = position.x;
      target.y = position.y;
    }
    velocity.x += ((target.x - position.x) * 5 - velocity.x * 3.2) * step;
    velocity.y += ((target.y - position.y) * 5 - velocity.y * 3.2) * step;
    position.x += velocity.x * step;
    position.y += velocity.y * step;
    const moving = Math.hypot(velocity.x, velocity.y) > 1;

    const size = RADIUS * rest.scale;
    const bob = still ? 0 : size * 0.06 * Math.sin(seconds * 1.2);
    const from = { x: position.x, y: position.y + bob };
    orbAt = { center: from, size };
    touch.style.width = `${size * 2}px`;
    touch.style.height = `${size * 2}px`;
    touch.style.transform = `translate3d(${from.x - size}px, ${from.y - size}px, 0)`;

    // A spin left from a drag slows down by itself.
    if (!hand && (spin.x !== 0 || spin.y !== 0)) {
      turn = turned(turn, spin.x * step, spin.y * step);
      const slow = Math.exp(-step * 2.5);
      spin.x = Math.abs(spin.x * slow) < 0.01 ? 0 : spin.x * slow;
      spin.y = Math.abs(spin.y * slow) < 0.01 ? 0 : spin.y * slow;
    }
    // How long ago the poke was; the shader shapes the dent from it.
    const pokeAge = Math.min(
      poked ? seconds - poked.at : DENT_SECONDS,
      DENT_SECONDS,
    );
    const handled =
      hand !== undefined ||
      pokeAge < DENT_SECONDS ||
      spin.x !== 0 ||
      spin.y !== 0;
    for (const beam of [...beams]) {
      const age = seconds - beam.started;
      if (age < 0) continue;
      if (age > GONE) {
        beam.element.remove();
        beams.splice(beams.indexOf(beam), 1);
        continue;
      }
      if (beam.target.element.isConnected)
        beam.end = middle(beam.target.element);
      if (age >= LAND) beam.land();
      const reach = Math.min(1, Math.max(0, (age - AIM) / REACH));
      if (reach === 1 && !beam.hit) {
        beam.hit = true;
        charge = 0.6;
        strike(beam.target, beam.end);
      }
      const length = Math.hypot(beam.end.x - from.x, beam.end.y - from.y);
      const angle = Math.atan2(beam.end.y - from.y, beam.end.x - from.x);
      beam.element.style.width = `${length}px`;
      beam.element.style.opacity = String(
        age < LAND ? 1 : Math.max(0, 1 - (age - LAND) / (GONE - LAND)),
      );
      beam.element.style.transform = `translate3d(${from.x}px, ${from.y}px, 0) rotate(${angle}rad) scaleX(${reach})`;
    }

    frames += 1;
    // At rest, every other frame is enough.
    if (
      level < 0.02 &&
      !moving &&
      !handled &&
      beams.length === 0 &&
      frames % 2 === 1
    )
      return;

    const pixels = devicePixelRatio || 1;
    const box = Math.ceil(size * 4.8);
    if (canvas.width !== Math.round(box * pixels) || scale !== pixels) {
      scale = pixels;
      canvas.width = Math.round(box * pixels);
      canvas.height = Math.round(box * pixels);
      canvas.style.width = `${box}px`;
      canvas.style.height = `${box}px`;
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    canvas.style.transform = `translate3d(${from.x - box / 2}px, ${from.y - box / 2}px, 0)`;
    gl.uniform2f(resolution, canvas.width, canvas.height);
    gl.uniform2f(center, canvas.width / 2, canvas.height / 2);
    gl.uniform1f(
      radius,
      size *
        pixels *
        (1 + 0.05 * level * Math.sin(seconds * 3) + 0.06 * charge),
    );
    gl.uniform1f(time, still ? 0 : seconds);
    gl.uniform1f(energy, level + charge);
    gl.uniform1f(flowUniform, flow);
    // WebGL takes the matrix column by column.
    gl.uniformMatrix3fv(turnUniform, false, columns(turn));
    gl.uniform3fv(pokeUniform, poked?.where ?? [0, 0, 1]);
    gl.uniform1f(pokeAgeUniform, pokeAge);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  native.requestAnimationFrame(frame);

  /** Where the orb is drawn now, for the pointer. */
  let orbAt: { center: Point; size: number } | undefined;

  touch.addEventListener("pointerdown", (event) => {
    touch.setPointerCapture(event.pointerId);
    const at = { x: event.clientX, y: event.clientY };
    hand = {
      id: event.pointerId,
      start: at,
      last: at,
      moves: [],
      dragged: false,
    };
    spin.x = 0;
    spin.y = 0;
  });
  touch.addEventListener("pointermove", (event) => {
    if (!hand || event.pointerId !== hand.id) return;
    const dx = event.clientX - hand.last.x;
    const dy = event.clientY - hand.last.y;
    if (
      !hand.dragged &&
      Math.hypot(event.clientX - hand.start.x, event.clientY - hand.start.y) >
        DRAG_PIXELS
    )
      hand.dragged = true;
    if (hand.dragged) {
      const across = dx * TURN_PER_PIXEL;
      const down = dy * TURN_PER_PIXEL;
      turn = turned(turn, across, down);
      // Kept to work out the spin a flick leaves when the hand lets go.
      hand.moves.push({ at: event.timeStamp, across, down });
      hand.moves = hand.moves.filter(
        (move) => event.timeStamp - move.at <= FLICK_MS,
      );
    }
    hand.last = { x: event.clientX, y: event.clientY };
  });
  const letGo = (event: PointerEvent) => {
    if (!hand || event.pointerId !== hand.id) return;
    if (!hand.dragged && orbAt) {
      // A click: a dent where it landed, on the side facing the person.
      const u = (event.clientX - orbAt.center.x) / orbAt.size;
      const v = -(event.clientY - orbAt.center.y) / orbAt.size;
      const flat = Math.hypot(u, v);
      const where: [number, number, number] =
        flat >= 1
          ? [u / flat, v / flat, 0]
          : [u, v, Math.sqrt(1 - flat * flat)];
      poked = { at: last, where };
      charge = Math.max(charge, 0.4);
    } else if (hand.dragged) {
      // A flick: the hand's speed over its last moments, if it was still
      // moving when it let go. A hand that stopped first leaves no spin.
      const recent = hand.moves.filter(
        (move) => event.timeStamp - move.at <= FLICK_MS,
      );
      const first = recent[0];
      const seconds = first ? (event.timeStamp - first.at) / 1000 : 0;
      if (recent.length >= 2 && seconds > 0.02) {
        const across = recent.reduce((sum, move) => sum + move.across, 0);
        const down = recent.reduce((sum, move) => sum + move.down, 0);
        const x = clamp(across / seconds, MAX_SPIN);
        const y = clamp(down / seconds, MAX_SPIN);
        if (Math.hypot(x, y) >= MIN_SPIN) {
          spin.x = x;
          spin.y = y;
        }
      }
    }
    hand = undefined;
  };
  touch.addEventListener("pointerup", letGo);
  touch.addEventListener("pointercancel", letGo);

  return {
    setBusy(working) {
      busy = working;
      home.classList.toggle("orb-busy", working);
    },
    zap(targets) {
      const first = targets[0];
      if (still || !first || !position) return undefined;
      const started = last;
      // Fly toward the first target, and stop a little short of it.
      const end = middle(first.element);
      const away = Math.hypot(position.x - end.x, position.y - end.y) || 1;
      const keep = Math.min(away, 180);
      focus = {
        point: {
          x: end.x + ((position.x - end.x) / away) * keep,
          y: end.y + ((position.y - end.y) / away) * keep,
        },
        until: started + 1.1,
      };
      // The frame loop lands the change; a timer does it when frames stop
      // (a hidden tab), so the canvas never waits long on the orb.
      return new Promise((resolve) => {
        native.setTimeout(resolve, WAIT_MS);
        for (const target of targets) {
          const element = document.createElement("div");
          element.className = "orb-beam";
          element.style.opacity = "0";
          document.body.append(element);
          beams.push({
            element,
            target,
            started,
            end: middle(target.element),
            hit: false,
            land: () => resolve(),
          });
        }
      });
    },
  };
}

/** The middle of what an element shows, on the page: of its children
 * together when it has any, since a wide row or grid can be mostly empty. */
function middle(element: Element): Point {
  const rects = [...element.children]
    .map((child) => child.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0);
  const own = element.getBoundingClientRect();
  const left = Math.min(...rects.map((rect) => rect.left), Infinity);
  const top = Math.min(...rects.map((rect) => rect.top), Infinity);
  const right = Math.max(...rects.map((rect) => rect.right), -Infinity);
  const bottom = Math.max(...rects.map((rect) => rect.bottom), -Infinity);
  return rects.length > 0
    ? { x: (left + right) / 2, y: (top + bottom) / 2 }
    : { x: own.left + own.width / 2, y: own.top + own.height / 2 };
}

/** The hit: a spark where the beam lands, and the element lights up (and
 * fades, if it is about to be replaced). */
function strike(target: ZapTarget, at: Point) {
  const spark = document.createElement("div");
  spark.className = "orb-spark";
  spark.style.left = `${at.x}px`;
  spark.style.top = `${at.y}px`;
  document.body.append(spark);
  native.setTimeout(() => spark.remove(), 600);
  target.element.classList.add(target.vanish ? "orb-zapped" : "orb-hit");
  native.setTimeout(() => target.element.classList.remove("orb-hit"), 500);
}

/** Where the orb rests: the middle of its home in the rail, or, when the
 * rail is hidden (a narrow window), small in the area's lower right corner. */
function restingPlace(home: HTMLElement, area: HTMLElement): Resting {
  const rect = home.getBoundingClientRect();
  if (rect.width > 0 && rect.bottom <= innerHeight && rect.right <= innerWidth)
    return {
      point: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
      scale: 1,
    };
  const room = area.getBoundingClientRect();
  return {
    point: { x: room.right - RADIUS, y: room.bottom - RADIUS },
    scale: 0.5,
  };
}

/** Compiles and links the orb's shaders. */
function link(gl: WebGLRenderingContext): WebGLProgram | undefined {
  const program = gl.createProgram();
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  if (!program || !vertex || !fragment) return undefined;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : undefined;
}

function compile(
  gl: WebGLRenderingContext,
  kind: number,
  source: string,
): WebGLShader | undefined {
  const shader = gl.createShader(kind);
  if (!shader) return undefined;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : undefined;
}
