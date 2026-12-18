import {
  type BufferGeometry,
  Color,
  DoubleSide,
  Group,
  type Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  SphereGeometry,
  TorusGeometry,
} from "three";
import {
  faceZ,
  headGeometry,
  loft,
  type Point,
  surface,
  sweep,
} from "./geometry";

export type DealerAppearance = {
  skinColor?: string;
  dressColor?: string;
  hairColor?: string;
};
export function createMaterials(appearance: DealerAppearance) {
  return {
    skin: new MeshPhysicalMaterial({
      color: appearance.skinColor ?? "#cf9c82",
      roughness: 0.54,
      metalness: 0,
      sheen: 0.18,
      sheenColor: new Color("#ecb3a0"),
      sheenRoughness: 0.85,
    }),
    face: new MeshPhysicalMaterial({
      color: "#ffffff",
      vertexColors: true,
      roughness: 0.52,
      sheen: 0.16,
      sheenColor: new Color("#e3aa97"),
    }),
    dress: new MeshPhysicalMaterial({
      color: appearance.dressColor ?? "#111319",
      roughness: 0.48,
      sheen: 0.65,
      sheenColor: new Color("#454751"),
      sheenRoughness: 0.48,
    }),
    piping: new MeshStandardMaterial({ color: "#24262c", roughness: 0.6 }),
    hair: new MeshPhysicalMaterial({
      color: appearance.hairColor ?? "#17100e",
      roughness: 0.48,
      sheen: 0.7,
      sheenColor: new Color("#483126"),
      sheenRoughness: 0.43,
    }),
    hairLight: new MeshPhysicalMaterial({
      color: appearance.hairColor ?? "#251813",
      roughness: 0.5,
      sheen: 0.6,
      sheenColor: new Color("#513a2c"),
    }),
    hairDark: new MeshStandardMaterial({ color: "#170e0c", roughness: 0.5 }),
    lips: new MeshPhysicalMaterial({
      color: "#934e50",
      roughness: 0.43,
      clearcoat: 0.15,
      clearcoatRoughness: 0.5,
      side: DoubleSide,
    }),
    lipLine: new MeshStandardMaterial({ color: "#542c2b", roughness: 0.85 }),
    lid: new MeshStandardMaterial({ color: "#b7826c", roughness: 0.6 }),
    lash: new MeshStandardMaterial({ color: "#261710", roughness: 0.8 }),
    sclera: new MeshPhysicalMaterial({
      color: "#e5dcd0",
      roughness: 0.28,
      clearcoat: 0.3,
      side: DoubleSide,
    }),
    iris: new MeshPhysicalMaterial({
      color: "#614430",
      roughness: 0.3,
      clearcoat: 0.65,
    }),
    pupil: new MeshStandardMaterial({ color: "#100c09", roughness: 0.2 }),
    glint: new MeshStandardMaterial({
      color: "#fff3df",
      emissive: "#fff3df",
      emissiveIntensity: 0.3,
      roughness: 0.1,
    }),
    gold: new MeshStandardMaterial({
      color: "#bd9b59",
      metalness: 0.85,
      roughness: 0.24,
    }),
    pearl: new MeshPhysicalMaterial({
      color: "#e7dcc8",
      metalness: 0.12,
      roughness: 0.23,
      iridescence: 0.3,
    }),
    nails: new MeshPhysicalMaterial({
      color: "#c99182",
      roughness: 0.33,
      clearcoat: 0.5,
    }),
  };
}
export type DealerMaterials = ReturnType<typeof createMaterials>;

export function mesh(
  geometry: BufferGeometry,
  material: Material,
  name: string,
) {
  const result = new Mesh(geometry, material);
  result.name = name;
  result.castShadow = true;
  result.receiveShadow = true;
  return result;
}
function ellipsoid(
  parent: Group,
  material: Material,
  name: string,
  position: Point,
  scale: Point,
) {
  const result = mesh(new SphereGeometry(1, 24, 16), material, name);
  result.position.set(...position);
  result.scale.set(...scale);
  parent.add(result);
  return result;
}
function line(
  parent: Group,
  material: Material,
  name: string,
  points: Point[],
  radius: number,
) {
  parent.add(
    mesh(
      sweep(
        points,
        () => radius,
        () => radius,
        40,
        8,
      ),
      material,
      name,
    ),
  );
}

export function createFace(materials: DealerMaterials, skinColor?: string) {
  const head = new Group();
  head.name = "DealerPortrait";
  head.add(mesh(headGeometry(skinColor), materials.face, "SculptedFace"));
  for (const sign of [-1, 1]) {
    const side = sign === 1 ? "left" : "right";
    ellipsoid(
      head,
      materials.skin,
      `${side}Ear`,
      [sign * 0.085, 0.108, -0.005],
      [0.014, 0.025, 0.01],
    );
    ellipsoid(
      head,
      materials.lid,
      `${side}EarConcha`,
      [sign * 0.093, 0.11, 0.001],
      [0.004, 0.015, 0.007],
    );
    ellipsoid(
      head,
      materials.gold,
      `${side}EarringStud`,
      [sign * 0.09, 0.084, 0.008],
      [0.003, 0.003, 0.003],
    );
    const hoop = mesh(
      new TorusGeometry(0.009, 0.0015, 8, 32),
      materials.gold,
      `${side}Earring`,
    );
    hoop.position.set(sign * 0.091, 0.073, 0.008);
    head.add(hoop);
    ellipsoid(
      head,
      materials.pearl,
      `${side}Pearl`,
      [sign * 0.091, 0.06, 0.01],
      [0.004, 0.006, 0.004],
    );

    // Almond-shaped eye openings follow the cheek surface. The iris remains inset.
    const eyeX = sign * 0.037,
      eyeY = 0.151,
      half = 0.021;
    const eyePoint = (u: number, v: number): Point => {
      const x = eyeX + (u * 2 - 1) * half;
      const arc = Math.sin(u * Math.PI) ** 0.85;
      const tilt = sign * (x - eyeX) * 0.1;
      const y =
        eyeY +
        tilt +
        (v < 0.5 ? -0.0048 * arc * (1 - v * 2) : 0.007 * arc * (v * 2 - 1));
      return [
        x,
        y,
        faceZ(x, y) +
          0.0015 +
          0.004 * Math.sin(u * Math.PI) * Math.sin(v * Math.PI),
      ];
    };
    head.add(
      mesh(surface(12, 48, eyePoint), materials.sclera, `${side}EyeWhite`),
    );
    const eyeZ = faceZ(eyeX, eyeY) + 0.0055;
    const irisPatch = (radius: number, offset: number) =>
      surface(14, 48, (u, v) => {
        const a = -u * Math.PI * 2,
          r = radius * v;
        const x = eyeX + Math.cos(a) * r;
        const along = (x - eyeX) / (half * 2) + 0.5;
        const lower = eyePoint(along, 0)[1] + 0.0004,
          upper = eyePoint(along, 1)[1] - 0.0004;
        const y = Math.max(lower, Math.min(upper, eyeY + Math.sin(a) * r));
        return [x, y, faceZ(x, y) + 0.006 + offset];
      });
    head.add(mesh(irisPatch(0.0089, 0), materials.lash, `${side}LimbalRing`));
    head.add(mesh(irisPatch(0.0081, 0.0002), materials.iris, `${side}Iris`));
    ellipsoid(
      head,
      materials.pupil,
      `${side}Pupil`,
      [eyeX, eyeY, eyeZ + 0.0018],
      [0.0035, 0.0036, 0.0006],
    );
    ellipsoid(
      head,
      materials.glint,
      `${side}Catchlight`,
      [eyeX - 0.0022, eyeY + 0.0025, eyeZ + 0.0026],
      [0.00105, 0.00105, 0.00045],
    );
    for (const upper of [false, true]) {
      const points: Point[] = [];
      for (let i = 0; i <= 18; i++) {
        const p = eyePoint(i / 18, upper ? 1 : 0);
        p[2] += 0.0009;
        points.push(p);
      }
      line(
        head,
        upper ? materials.lash : materials.lid,
        `${side}${upper ? "Upper" : "Lower"}Lid`,
        points,
        upper ? 0.0011 : 0.0012,
      );
    }
    const brow = surface(4, 40, (u, v) => {
      const x = sign * (0.017 + 0.047 * u);
      const y =
        0.177 +
        0.008 * Math.sin(u * Math.PI * 0.9) -
        0.004 * u +
        (v - 0.5) * 0.006 * Math.sin(Math.PI * (0.08 + 0.87 * u));
      return [x, y, faceZ(x, y) + 0.0018];
    });
    // Reversing the horizontal parameter on the right changes winding.
    const eyebrow = mesh(brow, materials.hairDark, `${side}Brow`);
    eyebrow.material = materials.hairDark;
    head.add(eyebrow);
    ellipsoid(
      head,
      materials.lipLine,
      `${side}Nostril`,
      [sign * 0.012, 0.0955, faceZ(sign * 0.012, 0.0955) + 0.0004],
      [0.004, 0.0016, 0.0011],
    );
  }

  const mouthY = 0.056;
  for (const upper of [true, false]) {
    const lips = surface(12, 64, (u, v) => {
      const x = (u * 2 - 1) * 0.03;
      const taper = Math.sin(Math.PI * u);
      const seam = mouthY - 0.0015 * Math.cos(((x / 0.03) * Math.PI) / 2);
      const cupid =
        0.0055 + 0.004 * Math.exp(-(((Math.abs(x) - 0.009) / 0.007) ** 2));
      const y = seam + (upper ? cupid : -0.009) * taper * v;
      const z =
        faceZ(x, y) +
        0.001 +
        0.005 * taper * Math.sin(Math.PI * (0.13 + 0.87 * v));
      return [x, y, z];
    });
    head.add(mesh(lips, materials.lips, upper ? "CupidBow" : "LowerLip"));
  }
  line(
    head,
    materials.lipLine,
    "MouthSeam",
    Array.from({ length: 25 }, (_, i): Point => {
      const x = ((i / 24) * 2 - 1) * 0.029;
      const y = mouthY - 0.0015 * Math.cos(((x / 0.03) * Math.PI) / 2);
      return [x, y, faceZ(x, y) + 0.003];
    }),
    0.0006,
  );
  return head;
}

export function createHair(materials: DealerMaterials) {
  const hair = new Group();
  hair.name = "LooseWavedHair";
  const cap = surface(48, 64, (u, v) => {
    const azimuth = u * Math.PI * 2;
    const front = Math.max(0, Math.cos(azimuth));
    const end = 2.08 - 0.98 * front ** 3;
    const polar = 0.001 + v * end;
    const part = 0.002 * Math.cos(azimuth * 2);
    return [
      0.097 * Math.sin(polar) * Math.sin(azimuth),
      0.158 + (0.128 + part) * Math.cos(polar),
      -0.005 + 0.102 * Math.sin(polar) * Math.cos(azimuth),
    ];
  });
  // Cap parameterization points inward; invert triangle winding once.
  const index = cap.getIndex();
  if (!index) throw new Error("the cap geometry has no index");
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    index.setX(i, index.getX(i + 1));
    index.setX(i + 1, a);
  }
  cap.computeVertexNormals();
  hair.add(mesh(cap, materials.hair, "Crown"));
  // Back fall is one coherent mass; broad locks overlap it without a tube-like silhouette.
  const back = loft(
    [
      [-0.3, 0.015, 0.008, 0.008, -0.035],
      [-0.28, 0.076, 0.02, 0.027, -0.04],
      [-0.23, 0.11, 0.027, 0.043, -0.049],
      [-0.16, 0.126, 0.038, 0.048, -0.054],
      [-0.07, 0.117, 0.043, 0.054, -0.048],
      [0.015, 0.109, 0.045, 0.06, -0.044],
      [0.12, 0.096, 0.029, 0.071, -0.034],
      [0.22, 0.07, 0.02, 0.038, -0.052],
    ],
    72,
    64,
  );
  hair.add(mesh(back, materials.hairDark, "HairBackVolume"));
  for (const sign of [-1, 1]) {
    for (let lock = 0; lock < 9; lock++) {
      const t = lock / 8;
      const front = lock < 4;
      const x = 0.092 + 0.024 * Math.sin(t * Math.PI);
      const z = front ? 0.052 - lock * 0.01 : -0.012 - (lock - 4) * 0.013;
      const end = -0.27 - 0.035 * Math.sin(lock * 2.4);
      const points: Point[] = [
        [sign * (0.007 + t * 0.068), 0.282 - t * 0.044, 0.018 - t * 0.07],
        [sign * (0.07 + t * 0.02), 0.239 - t * 0.042, front ? 0.074 : z],
        [sign * x, 0.151, z + 0.005],
        [sign * (x + 0.015), 0.07, z + 0.002],
        [sign * (x + 0.002), -0.015, z + 0.019],
        [sign * (x + 0.027), -0.105, z + 0.042],
        [sign * (x + 0.035), -0.175, z + 0.029],
        [sign * (x + 0.002), end, z + 0.014],
      ];
      const width = 0.021 + 0.007 * Math.sin(t * Math.PI);
      const taper = (v: number) =>
        Math.max(0.00001, Math.sin(Math.PI * v)) ** 0.55;
      hair.add(
        mesh(
          sweep(
            points,
            (v) => width * taper(v),
            (v) => 0.01 * taper(v),
            56,
            10,
          ),
          lock % 4 === 0 ? materials.hairLight : materials.hair,
          `Hair_${sign}_${lock}`,
        ),
      );
      // Subtle longitudinal ribbons follow each sculpted wave.
      for (let strand = 0; strand < 2; strand++) {
        const strandPoints = points
          .slice(2)
          .map(
            ([px, py, pz], i): Point => [
              px + sign * (strand - 0.5) * 0.006,
              py,
              pz + (i > 0 ? 0.009 : 0.003),
            ],
          );
        hair.add(
          mesh(
            sweep(
              strandPoints,
              (v) => 0.00055 * taper(v),
              (v) => 0.0003 * taper(v),
              40,
              4,
            ),
            materials.hairLight,
            `HairRibbon_${sign}_${lock}_${strand}`,
          ),
        );
      }
    }
  }
  return hair;
}
