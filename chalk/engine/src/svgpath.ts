// SVG path data ("M 10 10 C 20 0 40 0 50 10 Z") → polylines, one per subpath.
// Freeform drawing in the board language uses this syntax because models have
// seen a great deal of it. Supports M L H V C S Q T A Z, absolute and relative.
// Malformed input stops at the bad command and keeps what came before.

import { num as at } from "./num.ts";

/** Flattens path data into polylines [x, y, x, y, ...]. */
export function flattenPath(d: string, tolerance = 1): number[][] {
  const tokens =
    d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const out: number[][] = [];
  let cur: number[] = [];
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  // Last control point, for S and T.
  let lcx = 0;
  let lcy = 0;
  let prev = "";
  let i = 0;
  let cmd = "";
  const num = (): number | undefined => {
    const t = tokens[i];
    if (t === undefined || isCommand(t)) return undefined;
    i++;
    return Number(t);
  };
  /** The next `count` numbers, or undefined if the data runs short. */
  const take = (count: number): number[] | undefined => {
    const v: number[] = [];
    for (let k = 0; k < count; k++) {
      const n = num();
      if (n === undefined) return undefined;
      v.push(n);
    }
    return v;
  };
  const flush = () => {
    if (cur.length >= 4) out.push(cur);
    cur = [];
  };
  const lineTo = (nx: number, ny: number) => {
    if (!cur.length) cur.push(x, y);
    cur.push(nx, ny);
    x = nx;
    y = ny;
  };
  const steps = (len: number) =>
    Math.max(4, Math.min(64, Math.ceil(len / (6 * tolerance))));
  const cubic = (
    c1x: number,
    c1y: number,
    c2x: number,
    c2y: number,
    ex: number,
    ey: number,
  ) => {
    const n = steps(
      Math.hypot(c1x - x, c1y - y) +
        Math.hypot(c2x - c1x, c2y - c1y) +
        Math.hypot(ex - c2x, ey - c2y),
    );
    const [x0, y0] = [x, y];
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const u = 1 - t;
      lineTo(
        u * u * u * x0 +
          3 * u * u * t * c1x +
          3 * u * t * t * c2x +
          t * t * t * ex,
        u * u * u * y0 +
          3 * u * u * t * c1y +
          3 * u * t * t * c2y +
          t * t * t * ey,
      );
    }
    lcx = c2x;
    lcy = c2y;
  };
  const quad = (cx: number, cy: number, ex: number, ey: number) => {
    const n = steps(Math.hypot(cx - x, cy - y) + Math.hypot(ex - cx, ey - cy));
    const [x0, y0] = [x, y];
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      const u = 1 - t;
      lineTo(
        u * u * x0 + 2 * u * t * cx + t * t * ex,
        u * u * y0 + 2 * u * t * cy + t * t * ey,
      );
    }
    lcx = cx;
    lcy = cy;
  };
  const arc = (
    rx: number,
    ry: number,
    rot: number,
    large: number,
    sweep: number,
    ex: number,
    ey: number,
  ) => {
    // Endpoint → center parameterization (SVG spec F.6.5).
    if (!rx || !ry) return lineTo(ex, ey);
    const phi = (rot * Math.PI) / 180;
    const cos = Math.cos(phi);
    const sin = Math.sin(phi);
    const dx = (x - ex) / 2;
    const dy = (y - ey) / 2;
    const x1 = cos * dx + sin * dy;
    const y1 = -sin * dx + cos * dy;
    rx = Math.abs(rx);
    ry = Math.abs(ry);
    const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
    if (lambda > 1) {
      rx *= Math.sqrt(lambda);
      ry *= Math.sqrt(lambda);
    }
    const sign = large === sweep ? -1 : 1;
    const num2 = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
    const coef =
      sign *
      Math.sqrt(Math.max(0, num2 / (rx * rx * y1 * y1 + ry * ry * x1 * x1)));
    const cx1 = (coef * rx * y1) / ry;
    const cy1 = (-coef * ry * x1) / rx;
    const cx = cos * cx1 - sin * cy1 + (x + ex) / 2;
    const cy = sin * cx1 + cos * cy1 + (y + ey) / 2;
    const ang = (ux: number, uy: number, vx: number, vy: number) =>
      Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = ang(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
    let dt = ang(
      (x1 - cx1) / rx,
      (y1 - cy1) / ry,
      (-x1 - cx1) / rx,
      (-y1 - cy1) / ry,
    );
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    const n = steps(Math.abs(dt) * Math.max(rx, ry));
    for (let k = 1; k <= n; k++) {
      const t = t1 + (dt * k) / n;
      const px = rx * Math.cos(t);
      const py = ry * Math.sin(t);
      lineTo(cos * px - sin * py + cx, sin * px + cos * py + cy);
    }
  };

  while (i < tokens.length) {
    const t = tokens[i] ?? "";
    if (isCommand(t)) {
      cmd = t;
      i++;
    } else if (!cmd) return out;
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? x : 0;
    const oy = rel ? y : 0;
    const c = cmd.toUpperCase();
    if (c === "Z") {
      if (cur.length) lineTo(sx, sy);
      flush();
      prev = c;
      // Z takes no numbers; a number after it is malformed.
      if (i < tokens.length && !isCommand(tokens[i] ?? "")) break;
      continue;
    }
    const before = i;
    if (c === "M") {
      const nx = num();
      const ny = num();
      if (nx === undefined || ny === undefined) break;
      flush();
      x = ox + nx;
      y = oy + ny;
      sx = x;
      sy = y;
      // Further pairs after M are line-tos.
      cmd = rel ? "l" : "L";
    } else if (c === "L") {
      const nx = num();
      const ny = num();
      if (nx === undefined || ny === undefined) break;
      lineTo(ox + nx, oy + ny);
    } else if (c === "H") {
      const nx = num();
      if (nx === undefined) break;
      lineTo(ox + nx, y);
    } else if (c === "V") {
      const ny = num();
      if (ny === undefined) break;
      lineTo(x, oy + ny);
    } else if (c === "C") {
      const v = take(6);
      if (!v) break;
      cubic(
        ox + at(v, 0),
        oy + at(v, 1),
        ox + at(v, 2),
        oy + at(v, 3),
        ox + at(v, 4),
        oy + at(v, 5),
      );
    } else if (c === "S") {
      const v = take(4);
      if (!v) break;
      const [rx, ry] =
        prev === "C" || prev === "S" ? [2 * x - lcx, 2 * y - lcy] : [x, y];
      cubic(rx, ry, ox + at(v, 0), oy + at(v, 1), ox + at(v, 2), oy + at(v, 3));
    } else if (c === "Q") {
      const v = take(4);
      if (!v) break;
      quad(ox + at(v, 0), oy + at(v, 1), ox + at(v, 2), oy + at(v, 3));
    } else if (c === "T") {
      const v = take(2);
      if (!v) break;
      const [qx, qy] =
        prev === "Q" || prev === "T" ? [2 * x - lcx, 2 * y - lcy] : [x, y];
      quad(qx, qy, ox + at(v, 0), oy + at(v, 1));
    } else if (c === "A") {
      const v = take(7);
      if (!v) break;
      arc(
        at(v, 0),
        at(v, 1),
        at(v, 2),
        at(v, 3),
        at(v, 4),
        ox + at(v, 5),
        oy + at(v, 6),
      );
    } else break;
    prev = c;
    if (i === before) break;
  }
  flush();
  return out;
}

/** A command letter. A number token can hold a letter too: the e of 1e2. */
function isCommand(token: string): boolean {
  return /^[a-zA-Z]$/.test(token);
}
