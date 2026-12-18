// The six instruments under the windscreen, each drawn on its own square
// canvas: airspeed, attitude (with the approach needles), altimeter,
// heading (with the controller's heading bug and a pointer to the runway),
// vertical speed, and a heading-up moving map.

import {
  AIM_POINT,
  clamp,
  FLAP_LIMIT,
  type FlightState,
  GLIDE_PATH,
  NM,
  rad,
  runwayFrame,
  type Scenario,
  verticalSpeed,
} from "../../src/flight.ts";
import type { Assigned } from "../../src/guidance.ts";

/** One point of the plane's track over the ground. */
export interface TrackPoint {
  x: number;
  y: number;
}

const FACE = "#121417";
const INK = "#e9edf1";
const DIM = "#8a939c";
const BUG = "#ff9f1c";
const NEEDLE = "#f4f4f4";
const MAGENTA = "#e65ce6";
const GREEN = "#43d17a";
/** The compass points the heading card spells out. */
const CARDINALS = new Map([
  [0, "N"],
  [90, "E"],
  [180, "S"],
  [270, "W"],
]);

/** Draws the round face and bezel of a dial, returns its radius. */
function face(ctx: CanvasRenderingContext2D, size: number): number {
  const r = size / 2;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = "#2a2e33";
  ctx.beginPath();
  ctx.arc(r, r, r - 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = FACE;
  ctx.beginPath();
  ctx.arc(r, r, r * 0.9, 0, Math.PI * 2);
  ctx.fill();
  return r * 0.9;
}

/** Draws a needle from the center at canvas angle `angle` (radians). */
function needle(
  ctx: CanvasRenderingContext2D,
  size: number,
  angle: number,
  length: number,
  width: number,
  color = NEEDLE,
): void {
  const c = size / 2;
  ctx.save();
  ctx.translate(c, c);
  ctx.rotate(angle);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-length * 0.15, -width / 2);
  ctx.lineTo(length * 0.92, -width / 3);
  ctx.lineTo(length, 0);
  ctx.lineTo(length * 0.92, width / 3);
  ctx.lineTo(-length * 0.15, width / 2);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = "#444";
  ctx.beginPath();
  ctx.arc(c, c, width * 0.9, 0, Math.PI * 2);
  ctx.fill();
}

/** Writes centered text. */
function label(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  px: number,
  color = INK,
  weight = 600,
): void {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${px}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
}

/** A digital readout box. */
function readout(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  px: number,
): void {
  ctx.font = `700 ${px}px ui-monospace, monospace`;
  const w = ctx.measureText(text).width + px * 0.8;
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#555";
  ctx.lineWidth = 1;
  ctx.fillRect(x - w / 2, y - px * 0.75, w, px * 1.5);
  ctx.strokeRect(x - w / 2, y - px * 0.75, w, px * 1.5);
  label(ctx, text, x, y + 1, px, INK, 700);
}

/** Airspeed: 40 to 200 knots around the dial, with the flap and normal arcs. */
export function drawAirspeed(
  ctx: CanvasRenderingContext2D,
  size: number,
  flight: FlightState,
  assigned: Assigned | null,
): void {
  const r = face(ctx, size);
  const c = size / 2;
  const angleOf = (kt: number) =>
    rad(-90 + ((clamp(kt, 40, 200) - 40) / 160) * 320);
  const arc = (from: number, to: number, color: string, radius: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = r * 0.07;
    ctx.beginPath();
    ctx.arc(c, c, radius, angleOf(from), angleOf(to));
    ctx.stroke();
  };
  arc(55, FLAP_LIMIT, "#f0f0f0", r * 0.78);
  arc(60, 149, GREEN, r * 0.86);
  arc(149, 176, "#ffd23f", r * 0.86);
  arc(176, 178, "#ff3b30", r * 0.86);
  for (let kt = 40; kt <= 200; kt += 10) {
    const a = angleOf(kt);
    const long = kt % 20 === 0;
    ctx.strokeStyle = INK;
    ctx.lineWidth = long ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * r * 0.92, c + Math.sin(a) * r * 0.92);
    ctx.lineTo(
      c + Math.cos(a) * r * (long ? 0.74 : 0.8),
      c + Math.sin(a) * r * (long ? 0.74 : 0.8),
    );
    ctx.stroke();
    if (long)
      label(
        ctx,
        String(kt),
        c + Math.cos(a) * r * 0.58,
        c + Math.sin(a) * r * 0.58,
        r * 0.15,
      );
  }
  if (assigned && assigned.speed > 0) {
    const a = angleOf(assigned.speed);
    ctx.fillStyle = BUG;
    ctx.beginPath();
    ctx.arc(
      c + Math.cos(a) * r * 0.96,
      c + Math.sin(a) * r * 0.96,
      r * 0.07,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }
  label(ctx, "KNOTS", c, c - r * 0.3, r * 0.11, DIM);
  readout(ctx, String(Math.round(flight.ias)), c, c + r * 0.32, r * 0.17);
  needle(ctx, size, angleOf(flight.ias), r * 0.85, r * 0.08);
}

/** Attitude: the artificial horizon, bank scale, and approach needles. */
export function drawAttitude(
  ctx: CanvasRenderingContext2D,
  size: number,
  flight: FlightState,
  scenario: Scenario,
): void {
  const r = face(ctx, size);
  const c = size / 2;
  const pxPerDeg = r / 30;
  ctx.save();
  ctx.beginPath();
  ctx.arc(c, c, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(c, c);
  ctx.rotate(rad(-flight.bank));
  ctx.translate(0, flight.pitch * pxPerDeg);
  ctx.fillStyle = "#3b82c4";
  ctx.fillRect(-size * 2, -size * 4, size * 4, size * 4);
  ctx.fillStyle = "#8a5a2b";
  ctx.fillRect(-size * 2, 0, size * 4, size * 4);
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-size, 0);
  ctx.lineTo(size, 0);
  ctx.stroke();
  ctx.lineWidth = 1.2;
  for (let p = -30; p <= 30; p += 5) {
    if (p === 0) continue;
    const y = -p * pxPerDeg;
    const w = p % 10 === 0 ? r * 0.35 : r * 0.16;
    ctx.beginPath();
    ctx.moveTo(-w / 2, y);
    ctx.lineTo(w / 2, y);
    ctx.stroke();
    if (p % 10 === 0) {
      label(ctx, String(Math.abs(p)), -w / 2 - r * 0.1, y, r * 0.1, "#fff");
      label(ctx, String(Math.abs(p)), w / 2 + r * 0.1, y, r * 0.1, "#fff");
    }
  }
  ctx.restore();

  // Bank scale, fixed to the case, with a pointer that turns with the bank.
  ctx.save();
  ctx.translate(c, c);
  ctx.strokeStyle = "#fff";
  for (const b of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const a = rad(b - 90);
    const inner = Math.abs(b) % 30 === 0 ? 0.8 : 0.86;
    ctx.lineWidth = b === 0 ? 3 : 1.5;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * inner, Math.sin(a) * r * inner);
    ctx.lineTo(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95);
    ctx.stroke();
  }
  ctx.rotate(rad(-flight.bank));
  ctx.fillStyle = BUG;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.79);
  ctx.lineTo(-r * 0.06, -r * 0.68);
  ctx.lineTo(r * 0.06, -r * 0.68);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // The little plane, fixed.
  ctx.strokeStyle = BUG;
  ctx.lineWidth = r * 0.05;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(c - r * 0.5, c);
  ctx.lineTo(c - r * 0.18, c);
  ctx.lineTo(c - r * 0.08, c + r * 0.08);
  ctx.moveTo(c + r * 0.5, c);
  ctx.lineTo(c + r * 0.18, c);
  ctx.lineTo(c + r * 0.08, c + r * 0.08);
  ctx.stroke();
  ctx.fillStyle = BUG;
  ctx.beginPath();
  ctx.arc(c, c, r * 0.035, 0, Math.PI * 2);
  ctx.fill();
  ctx.lineCap = "butt";

  // Approach needles once the plane is in front of the runway.
  const frame = runwayFrame(scenario, flight.x, flight.y);
  if (frame.approachNm > -0.3 && frame.approachNm < 15 && !flight.onGround) {
    const distance = Math.max(200, AIM_POINT - frame.along);
    // The centerline needle measures the angle from the far end of the runway.
    const toFarEnd = scenario.runwayLength - frame.along + 1000;
    const lateralAngle = (Math.atan2(frame.lateral, toFarEnd) * 180) / Math.PI;
    const glideAngle = (Math.atan2(flight.alt, distance) * 180) / Math.PI;
    // Full scale: 2.5 degrees across, 0.7 degrees up and down.
    const loc = clamp(-lateralAngle / 2.5, -1, 1);
    const gs = clamp((glideAngle - GLIDE_PATH) / 0.7, -1, 1);
    const scale = r * 0.62;
    ctx.fillStyle = MAGENTA;
    const diamond = (x: number, y: number) => {
      const d = r * 0.07;
      ctx.beginPath();
      ctx.moveTo(x, y - d);
      ctx.lineTo(x + d, y);
      ctx.lineTo(x, y + d);
      ctx.lineTo(x - d, y);
      ctx.closePath();
      ctx.fill();
    };
    // Glide path on the right edge: the diamond is where the path is.
    diamond(c + r * 0.82, c + gs * scale);
    // Centerline at the bottom: the diamond is where the runway is.
    diamond(c + loc * scale, c + r * 0.82);
  }
}

/** Altimeter: hundreds and thousands hands and a digital readout. */
export function drawAltimeter(
  ctx: CanvasRenderingContext2D,
  size: number,
  flight: FlightState,
  assigned: Assigned | null,
): void {
  const r = face(ctx, size);
  const c = size / 2;
  for (let i = 0; i < 50; i++) {
    const a = rad(-90 + i * 7.2);
    const long = i % 5 === 0;
    ctx.strokeStyle = INK;
    ctx.lineWidth = long ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * r * 0.92, c + Math.sin(a) * r * 0.92);
    ctx.lineTo(
      c + Math.cos(a) * r * (long ? 0.76 : 0.84),
      c + Math.sin(a) * r * (long ? 0.76 : 0.84),
    );
    ctx.stroke();
    if (long)
      label(
        ctx,
        String(i / 5),
        c + Math.cos(a) * r * 0.62,
        c + Math.sin(a) * r * 0.62,
        r * 0.16,
      );
  }
  label(ctx, "FEET", c, c - r * 0.3, r * 0.11, DIM);
  readout(
    ctx,
    Math.round(flight.alt).toLocaleString("en-US"),
    c,
    c + r * 0.38,
    r * 0.16,
  );
  if (assigned && assigned.altitude > 0)
    label(
      ctx,
      `▸ ${assigned.altitude.toLocaleString("en-US")}`,
      c,
      c + r * 0.62,
      r * 0.12,
      BUG,
      700,
    );
  needle(ctx, size, rad(-90 + (flight.alt / 10000) * 360), r * 0.5, r * 0.11);
  needle(
    ctx,
    size,
    rad(-90 + ((flight.alt % 1000) / 1000) * 360),
    r * 0.85,
    r * 0.07,
  );
}

/** Heading: a compass card that turns, the heading bug, and the runway pointer. */
export function drawHeading(
  ctx: CanvasRenderingContext2D,
  size: number,
  flight: FlightState,
  scenario: Scenario,
  assigned: Assigned | null,
): void {
  const r = face(ctx, size);
  const c = size / 2;
  ctx.save();
  ctx.translate(c, c);
  ctx.rotate(rad(-flight.heading));
  for (let h = 0; h < 360; h += 5) {
    const a = rad(h - 90);
    const long = h % 30 === 0;
    const mid = h % 10 === 0;
    ctx.strokeStyle = INK;
    ctx.lineWidth = long ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r * 0.92, Math.sin(a) * r * 0.92);
    const inner = long ? 0.76 : mid ? 0.82 : 0.86;
    ctx.lineTo(Math.cos(a) * r * inner, Math.sin(a) * r * inner);
    ctx.stroke();
    if (long) {
      ctx.save();
      ctx.translate(Math.cos(a) * r * 0.62, Math.sin(a) * r * 0.62);
      ctx.rotate(rad(h));
      const cardinal = CARDINALS.get(h);
      label(
        ctx,
        cardinal ?? String(h / 10),
        0,
        0,
        r * 0.15,
        cardinal ? BUG : INK,
      );
      ctx.restore();
    }
  }
  if (assigned) {
    ctx.save();
    ctx.rotate(rad(assigned.heading));
    ctx.fillStyle = BUG;
    ctx.fillRect(-r * 0.08, -r * 0.98, r * 0.16, r * 0.12);
    ctx.restore();
  }
  // Runway pointer: a green needle toward the threshold.
  const frame = runwayFrame(scenario, flight.x, flight.y);
  ctx.save();
  ctx.rotate(rad(frame.bearing));
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = r * 0.05;
  ctx.beginPath();
  ctx.moveTo(0, r * 0.5);
  ctx.lineTo(0, -r * 0.55);
  ctx.stroke();
  ctx.fillStyle = GREEN;
  ctx.beginPath();
  ctx.moveTo(0, -r * 0.7);
  ctx.lineTo(-r * 0.08, -r * 0.52);
  ctx.lineTo(r * 0.08, -r * 0.52);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  ctx.restore();
  // Lubber line and the little plane.
  ctx.fillStyle = BUG;
  ctx.beginPath();
  ctx.moveTo(c, c - r * 0.92);
  ctx.lineTo(c - r * 0.06, c - r * 1.02);
  ctx.lineTo(c + r * 0.06, c - r * 1.02);
  ctx.closePath();
  ctx.fill();
  label(ctx, "✈", c, c, r * 0.3, INK);
  readout(
    ctx,
    String(Math.round(flight.heading) % 360).padStart(3, "0"),
    c,
    c + r * 0.36,
    r * 0.15,
  );
}

/** Vertical speed: -2,000 to +2,000 feet per minute. */
export function drawVerticalSpeed(
  ctx: CanvasRenderingContext2D,
  size: number,
  flight: FlightState,
): void {
  const r = face(ctx, size);
  const c = size / 2;
  const angleOf = (fpm: number) =>
    rad(180 + (clamp(fpm, -2000, 2000) / 2000) * 170);
  for (let fpm = -2000; fpm <= 2000; fpm += 100) {
    const a = angleOf(fpm);
    const long = fpm % 500 === 0;
    ctx.strokeStyle = INK;
    ctx.lineWidth = long ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * r * 0.92, c + Math.sin(a) * r * 0.92);
    ctx.lineTo(
      c + Math.cos(a) * r * (long ? 0.76 : 0.85),
      c + Math.sin(a) * r * (long ? 0.76 : 0.85),
    );
    ctx.stroke();
    if (long && fpm % 1000 === 0)
      label(
        ctx,
        String(Math.abs(fpm / 100)),
        c + Math.cos(a) * r * 0.6,
        c + Math.sin(a) * r * 0.6,
        r * 0.15,
      );
  }
  label(ctx, "UP", c - r * 0.35, c - r * 0.25, r * 0.11, DIM);
  label(ctx, "DOWN", c - r * 0.35, c + r * 0.25, r * 0.11, DIM);
  label(ctx, "×100 FT/MIN", c + r * 0.2, c + r * 0.55, r * 0.09, DIM);
  const vs = verticalSpeed(flight);
  readout(
    ctx,
    `${vs >= 0 ? "+" : ""}${Math.round(vs / 10) * 10}`,
    c + r * 0.25,
    c + r * 0.3,
    r * 0.13,
  );
  needle(ctx, size, angleOf(vs), r * 0.85, r * 0.08);
}

/** A heading-up map with the runway, its extended centerline and the track. */
export function drawMap(
  ctx: CanvasRenderingContext2D,
  size: number,
  flight: FlightState,
  scenario: Scenario,
  assigned: Assigned | null,
  track: readonly TrackPoint[],
): void {
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = "#0b0f14";
  ctx.beginPath();
  ctx.roundRect(1, 1, size - 2, size - 2, size * 0.06);
  ctx.fill();
  const frame = runwayFrame(scenario, flight.x, flight.y);
  const ranges = [2, 5, 10, 20, 40];
  const range =
    ranges.find((nm) => nm >= frame.distanceNm * 1.15) ??
    ranges[ranges.length - 1] ??
    40;
  const px = (size * 0.42) / (range * NM);
  const cx = size / 2;
  const cy = size * 0.62;
  const h = rad(flight.heading);
  const toScreen = (x: number, y: number) => {
    const dx = x - flight.x;
    const dy = y - flight.y;
    const right = dx * Math.cos(h) - dy * Math.sin(h);
    const ahead = dx * Math.sin(h) + dy * Math.cos(h);
    return { sx: cx + right * px, sy: cy - ahead * px };
  };
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(1, 1, size - 2, size - 2, size * 0.06);
  ctx.clip();
  // Range ring.
  ctx.strokeStyle = "#2b3640";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(cx, cy, range * NM * px, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, (range / 2) * NM * px, 0, Math.PI * 2);
  ctx.stroke();
  // Extended centerline, 10 nm out.
  const r = rad(scenario.runwayHeading);
  const ux = Math.sin(r);
  const uy = Math.cos(r);
  const a = toScreen(0, 0);
  const far = toScreen(-ux * 10 * NM, -uy * 10 * NM);
  ctx.strokeStyle = MAGENTA;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(a.sx, a.sy);
  ctx.lineTo(far.sx, far.sy);
  ctx.stroke();
  ctx.setLineDash([]);
  // The runway.
  const b = toScreen(ux * scenario.runwayLength, uy * scenario.runwayLength);
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = Math.max(4, size * 0.025);
  ctx.beginPath();
  ctx.moveTo(a.sx, a.sy);
  ctx.lineTo(b.sx, b.sy);
  ctx.stroke();
  label(ctx, scenario.runway, a.sx, a.sy + size * 0.05, size * 0.05, "#fff");
  // Track.
  ctx.strokeStyle = "#5fb3ff";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  track.forEach((point, index) => {
    const s = toScreen(point.x, point.y);
    if (index === 0) ctx.moveTo(s.sx, s.sy);
    else ctx.lineTo(s.sx, s.sy);
  });
  ctx.lineTo(cx, cy);
  ctx.stroke();
  // Assigned heading line.
  if (assigned) {
    const turn = rad(assigned.heading - flight.heading);
    ctx.strokeStyle = BUG;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.sin(turn) * size, cy - Math.cos(turn) * size);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  ctx.restore();
  // The plane.
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.moveTo(cx, cy - size * 0.04);
  ctx.lineTo(cx - size * 0.03, cy + size * 0.03);
  ctx.lineTo(cx, cy + size * 0.015);
  ctx.lineTo(cx + size * 0.03, cy + size * 0.03);
  ctx.closePath();
  ctx.fill();
  label(ctx, `${range} NM`, size * 0.14, size * 0.08, size * 0.055, DIM);
  label(
    ctx,
    `${frame.distanceNm.toFixed(1)} nm`,
    size * 0.8,
    size * 0.08,
    size * 0.06,
    GREEN,
    700,
  );
}
