import {
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  Float32BufferAttribute,
  Uint16BufferAttribute,
  Vector3,
} from "three";

export type Point = [number, number, number];
export type Ring = [
  y: number,
  width: number,
  front: number,
  back: number,
  centerZ?: number,
];
export type Influence = { indices: number[]; weights: number[] };

/** A sampled surface with shared seams, smooth normals, and predictable UVs. */
export function surface(
  rows: number,
  columns: number,
  sample: (u: number, v: number) => Point,
) {
  const positions: number[] = [],
    uvs: number[] = [],
    indices: number[] = [];
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      positions.push(...sample(column / columns, row / rows));
      uvs.push(column / columns, row / rows);
      if (row < rows && column < columns) {
        const a = row * (columns + 1) + column,
          b = a + columns + 1;
        indices.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function profile(rings: Ring[], y: number): Ring {
  const index = rings.findIndex((ring) => ring[0] >= y);
  if (index <= 0) return rings[index === 0 ? 0 : rings.length - 1];
  const a = rings[index - 1],
    b = rings[index];
  const t = (y - a[0]) / (b[0] - a[0]);
  const previous = rings[Math.max(0, index - 2)],
    next = rings[Math.min(rings.length - 1, index + 1)];
  const interpolate = (channel: 1 | 2 | 3 | 4) => {
    const av = a[channel] ?? 0,
      bv = b[channel] ?? 0;
    const span = b[0] - a[0];
    const m0 = ((bv - (previous[channel] ?? 0)) / (b[0] - previous[0])) * span;
    const m1 = (((next[channel] ?? 0) - av) / (next[0] - a[0])) * span;
    return (
      (2 * t ** 3 - 3 * t ** 2 + 1) * av +
      (t ** 3 - 2 * t ** 2 + t) * m0 +
      (-2 * t ** 3 + 3 * t ** 2) * bv +
      (t ** 3 - t ** 2) * m1
    );
  };
  return [y, interpolate(1), interpolate(2), interpolate(3), interpolate(4)];
}

export function loft(rings: Ring[], rows = 64, columns = 64) {
  return surface(rows, columns, (u, v) => {
    const y = rings[0][0] + v * (rings[rings.length - 1][0] - rings[0][0]);
    const [, width, front, back, center = 0] = profile(rings, y);
    const angle = u * Math.PI * 2,
      c = Math.cos(angle);
    return [Math.sin(angle) * width, y, center + c * (c > 0 ? front : back)];
  });
}

const headRings: Ring[] = [
  [0, 0.012, 0.04, 0.025],
  [0.012, 0.036, 0.06, 0.039],
  [0.036, 0.057, 0.067, 0.053],
  [0.065, 0.071, 0.072, 0.067],
  [0.096, 0.084, 0.076, 0.081],
  [0.126, 0.087, 0.076, 0.087],
  [0.16, 0.084, 0.078, 0.091],
  [0.197, 0.085, 0.079, 0.087],
  [0.23, 0.075, 0.068, 0.075],
  [0.255, 0.055, 0.05, 0.055],
  [0.275, 0.001, 0.001, 0.001],
];
const gaussian = (x: number, center: number, width: number) =>
  Math.exp(-(((x - center) / width) ** 2));

/** Integrated bridge, tip, cheekbones, muzzle and chin, rather than stacked primitives. */
export function faceZ(x: number, y: number) {
  const [, width, front] = profile(headRings, y);
  const radial = Math.max(0, 1 - (x / width) ** 2);
  let z = front * radial ** 0.39;
  z += 0.015 * gaussian(x, 0, 0.01) * gaussian(y, 0.133, 0.041);
  z += 0.025 * gaussian(x, 0, 0.015) * gaussian(y, 0.105, 0.014);
  z +=
    0.008 *
    (gaussian(x, -0.017, 0.009) + gaussian(x, 0.017, 0.009)) *
    gaussian(y, 0.098, 0.009);
  z +=
    0.008 *
    (gaussian(x, -0.047, 0.024) + gaussian(x, 0.047, 0.024)) *
    gaussian(y, 0.115, 0.023);
  z -=
    0.006 *
    (gaussian(x, -0.036, 0.02) + gaussian(x, 0.036, 0.02)) *
    gaussian(y, 0.151, 0.012);
  z += 0.012 * gaussian(x, 0, 0.032) * gaussian(y, 0.06, 0.026);
  z += 0.005 * gaussian(x, 0, 0.025) * gaussian(y, 0.019, 0.012);
  return z;
}

export function headGeometry(skinColor?: string) {
  const geometry = surface(128, 96, (u, v) => {
    const y = 0.275 * v,
      angle = u * Math.PI * 2;
    const [, width, , back] = profile(headRings, y);
    const x = Math.sin(angle) * width;
    return [x, y, Math.cos(angle) >= 0 ? faceZ(x, y) : back * Math.cos(angle)];
  });
  const positions = geometry.getAttribute("position"),
    colors: number[] = [];
  const base = new Color(skinColor ?? "#cf9c82"),
    blush = new Color("#b77268"),
    shadow = new Color("#a67667");
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i),
      y = positions.getY(i),
      z = positions.getZ(i);
    const front = Math.max(0, Math.min(1, z / 0.06));
    const amount =
      (gaussian(x, -0.052, 0.024) + gaussian(x, 0.052, 0.024)) *
      gaussian(y, 0.104, 0.02) *
      0.3 *
      front;
    const eye =
      (gaussian(x, -0.038, 0.023) + gaussian(x, 0.038, 0.023)) *
      gaussian(y, 0.164, 0.011) *
      0.25 *
      front;
    const color = base.clone().lerp(blush, amount).lerp(shadow, eye);
    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return geometry;
}

/** Closed elliptical sweep. Width/depth are independently shaped for hair and anatomy. */
export function sweep(
  points: Point[],
  width: (t: number) => number,
  depth: (t: number) => number,
  steps = 48,
  sides = 12,
) {
  const curve = new CatmullRomCurve3(
    points.map((point) => new Vector3(...point)),
  );
  const geometry = surface(steps, sides, (u, t) => {
    const p = curve.getPoint(t),
      tangent = curve.getTangent(t);
    const across = new Vector3(0, 0, 1).cross(tangent).normalize();
    if (across.lengthSq() < 0.1) across.set(1, 0, 0);
    const normal = tangent.clone().cross(across).normalize();
    const angle = u * Math.PI * 2;
    p.addScaledVector(across, Math.cos(angle) * width(t)).addScaledVector(
      normal,
      Math.sin(angle) * depth(t),
    );
    return [p.x, p.y, p.z];
  });
  return geometry;
}

export function skinGeometry(
  geometry: BufferGeometry,
  influence: (x: number, y: number, z: number) => Influence,
) {
  const positions = geometry.getAttribute("position"),
    indices: number[] = [],
    weights: number[] = [];
  for (let i = 0; i < positions.count; i++) {
    const vertex = influence(
      positions.getX(i),
      positions.getY(i),
      positions.getZ(i),
    );
    for (let j = 0; j < 4; j++) {
      indices.push(vertex.indices[j] ?? 0);
      weights.push(vertex.weights[j] ?? 0);
    }
  }
  geometry.setAttribute("skinIndex", new Uint16BufferAttribute(indices, 4));
  geometry.setAttribute("skinWeight", new Float32BufferAttribute(weights, 4));
  return geometry;
}

export function blend(a: number, b: number, t: number): Influence {
  const weight = Math.max(0, Math.min(1, t));
  return { indices: [a, b], weights: [1 - weight, weight] };
}
