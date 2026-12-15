// Tiny visibility-graph pathfinder over the walkable floor polygon.
// Nodes are her start, the target and the hand-placed WAYPOINTS; two nodes
// are linked when the straight segment between them stays on the floor.
// Dijkstra over a dozen nodes is instant.

import { BLOCKED, type Point, STATIONS, WALKABLE, WAYPOINTS } from "./stations";

export function pointInPolygon(p: Point, poly: Point[] = WALKABLE): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      inside = !inside;
  }
  return inside;
}

export function onFloor(p: Point): boolean {
  if (!pointInPolygon(p)) return false;
  return !BLOCKED.some(
    (r) => p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h,
  );
}

/** True when every point along a→b (sampled every 6 px) is on the floor. */
export function segmentClear(a: Point, b: Point): boolean {
  const d = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(1, Math.ceil(d / 6));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    if (!onFloor({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }))
      return false;
  }
  return true;
}

/** Nearest point on the floor to p (used if she is ever placed off it). */
export function clampToFloor(p: Point): Point {
  if (onFloor(p)) return p;
  let best = p;
  let bestD = Infinity;
  for (let r = 4; r < 400 && bestD === Infinity; r += 4) {
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 16) {
      const q = { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r };
      if (onFloor(q)) {
        const d = Math.hypot(q.x - p.x, q.y - p.y);
        if (d < bestD) {
          best = q;
          bestD = d;
        }
      }
    }
  }
  return best;
}

/** Shortest floor path from `from` to `to`, as a list of points ending at `to`. */
export function findPath(from: Point, to: Point): Point[] {
  const start = clampToFloor(from);
  const goal = clampToFloor(to);
  if (segmentClear(start, goal)) return [goal];
  const nodes = [start, goal, ...WAYPOINTS, ...Object.values(STATIONS)];
  const n = nodes.length;
  const dist = new Array(n).fill(Infinity);
  const prev = new Array<number>(n).fill(-1);
  const done = new Array(n).fill(false);
  dist[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++)
      if (!done[i] && (u === -1 || dist[i] < dist[u])) u = i;
    if (u === -1 || dist[u] === Infinity || u === 1) break;
    done[u] = true;
    for (let v = 0; v < n; v++) {
      if (done[v] || v === u) continue;
      if (!segmentClear(nodes[u], nodes[v])) continue;
      const alt =
        dist[u] + Math.hypot(nodes[v].x - nodes[u].x, nodes[v].y - nodes[u].y);
      if (alt < dist[v]) {
        dist[v] = alt;
        prev[v] = u;
      }
    }
  }
  if (dist[1] === Infinity) return [goal]; // no route found: walk straight rather than freeze
  const path: Point[] = [];
  for (let v = 1; v !== 0; v = prev[v])
    path.unshift({ x: nodes[v].x, y: nodes[v].y });
  return path;
}
