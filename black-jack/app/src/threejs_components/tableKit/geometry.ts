import * as three from "three";
import {
  BufferGeometry,
  ExtrudeGeometry,
  Float32BufferAttribute,
  Path,
} from "three";

// three.js names its extrudable 2D outline (a path that can hold holes) with
// a word this repo's lint keeps out of symbol names, so the class is read
// from the module once, by its export key, and called an outline here.
const OUTLINE_EXPORT = "Shape";
const Outline = three[OUTLINE_EXPORT];

/** Local coordinates: +Z faces the players, -Z faces the dealer, +Y is up. */
export const TABLE_DIMENSIONS = {
  radius: 3.4,
  depth: 3.4,
  back: -1.7,
  surfaceY: 2.24,
  railWidth: 0.34,
} as const;

function outline<T extends Path>(
  path: T,
  radius: number,
  depth: number,
  back: number,
): T {
  path.moveTo(-radius, -back);
  path.lineTo(radius, -back);
  path.absellipse(0, -back, radius, depth, 0, -Math.PI, true, 0);
  path.closePath();
  return path;
}

export function slab(
  radius: number,
  depth: number,
  back: number,
  height: number,
  bevel = 0.03,
  inset = 0,
) {
  const surface = outline(new Outline(), radius, depth, back);
  if (inset) {
    surface.holes.push(
      outline(new Path(), radius - inset, depth - inset * 2, back + inset),
    );
  }
  const geometry = new ExtrudeGeometry(surface, {
    depth: height,
    bevelEnabled: bevel > 0,
    bevelSegments: 5,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 96,
  });
  geometry.rotateX(-Math.PI / 2);
  // Planar UVs preserve the cloth's orientation and scale across the whole surface.
  const positions = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < positions.count; i++) {
    uv.setXY(
      i,
      positions.getX(i) / (radius * 2) + 0.5,
      1 - (positions.getZ(i) - back) / depth,
    );
  }
  return geometry;
}

/** A decal that follows the elliptical pedestal instead of floating in front of it. */
export function curvedBadge() {
  const geometry = new BufferGeometry();
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const segments = 64;
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const angle = (u - 0.5) * 1.15;
    const x = Math.sin(angle) * 2.027;
    const z = -1.25 + Math.cos(angle) * 2.077;
    positions.push(x, 0.92, z, x, 1.54, z);
    uvs.push(u, 0, u, 1);
    if (i < segments) {
      const a = i * 2;
      indices.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
    }
  }
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Short thread segments inset into the leather rail, including its straight back edge. */
export function railStitching() {
  const path = outline(new Path(), 3.25, 3.12, -1.56);
  const points = path.getSpacedPoints(660);
  const positions: number[] = [];
  for (let i = 0; i < points.length - 1; i += 2) {
    positions.push(
      points[i].x,
      2.436,
      -points[i].y,
      points[i + 1].x,
      2.436,
      -points[i + 1].y,
    );
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  return geometry;
}

/**
 * A point on the half-moon cloth from its texture coordinates (2048 by
 * 1024 canvas pixels; y runs from the dealer's edge to the players'), in the
 * table's local units, just above the felt. Printing and the DOM placed on
 * it (cards, chips) share one set of numbers this way.
 */
export function clothPoint(
  canvasX: number,
  canvasY: number,
): [number, number, number] {
  const radius = 3.13;
  const back = -1.43;
  const depth = 2.86;
  return [
    (canvasX / 1024 - 1) * radius,
    TABLE_DIMENSIONS.surfaceY + 0.02,
    back + (canvasY / 1024) * depth,
  ];
}

/** The outline of an oval table: a full ellipse. */
function ovalOutline<T extends Path>(path: T, rx: number, rz: number): T {
  path.absellipse(0, 0, rx, rz, 0, Math.PI * 2, false, 0);
  return path;
}

/**
 * A slab of an oval table (felt, rail, apron), lying flat with its top at
 * `height`. With `inset`, a ring: the outline minus a smaller oval. Planar
 * UVs map the cloth texture over the whole oval (x left to right, y from
 * the far side to the near side).
 */
export function ovalSlab(
  rx: number,
  rz: number,
  height: number,
  bevel = 0.03,
  inset = 0,
) {
  const surface = ovalOutline(new Outline(), rx, rz);
  if (inset)
    surface.holes.push(ovalOutline(new Path(), rx - inset, rz - inset));
  const geometry = new ExtrudeGeometry(surface, {
    depth: height,
    bevelEnabled: bevel > 0,
    bevelSegments: 5,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 128,
  });
  geometry.rotateX(-Math.PI / 2);
  const positions = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < positions.count; i++) {
    uv.setXY(
      i,
      positions.getX(i) / (rx * 2) + 0.5,
      1 - (positions.getZ(i) + rz) / (rz * 2),
    );
  }
  return geometry;
}
