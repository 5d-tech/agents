import {
  type BufferGeometry,
  DoubleSide,
  Group,
  type Material,
  Mesh,
  SkinnedMesh,
  SphereGeometry,
  Vector3,
} from "three";
import {
  createFace,
  createHair,
  createMaterials,
  type DealerAppearance,
  mesh,
} from "./appearance";
import {
  blend,
  type Influence,
  loft,
  type Point,
  profile,
  type Ring,
  skinGeometry,
  surface,
  sweep,
} from "./geometry";
import {
  createDealerRig,
  type DealerBoneName,
  FINGERS,
  fingerBone,
  JOINTS,
} from "./rig";

export function buildDealer(appearance: DealerAppearance = {}) {
  const model = new Group();
  model.name = "DealerModel";
  const rig = createDealerRig();
  const materials = createMaterials(appearance);
  materials.hairDark.side = DoubleSide;
  model.add(rig.bones.root);
  const boneIndex = (name: DealerBoneName) =>
    rig.skeleton.bones.indexOf(rig.bones[name]);
  function skinned(
    geometry: BufferGeometry,
    material: Material,
    name: string,
    influence: (x: number, y: number, z: number) => Influence,
  ) {
    const result = new SkinnedMesh(skinGeometry(geometry, influence), material);
    result.name = name;
    result.castShadow = true;
    result.receiveShadow = true;
    // Bounds vary with keyframed hands. A single small character is cheap to keep visible.
    result.frustumCulled = false;
    model.add(result);
    result.bind(rig.skeleton);
    return result;
  }
  const bodyRings: Ring[] = [
    [0, 0.141, 0.09, 0.086],
    [0.08, 0.137, 0.087, 0.083],
    [0.18, 0.14, 0.092, 0.085],
    [0.27, 0.168, 0.111, 0.093],
    [0.355, 0.189, 0.121, 0.099],
    [0.43, 0.202, 0.092, 0.092],
    [0.477, 0.202, 0.067, 0.066],
    [0.505, 0.157, 0.057, 0.054],
    [0.535, 0.064, 0.044, 0.04],
    [0.555, 0.042, 0.036, 0.036],
    [0.6, 0.037, 0.035, 0.035],
    [0.661, 0.04, 0.039, 0.039],
  ];
  const bodyInfluence = (_x: number, y: number): Influence => {
    if (y < 0.21) return blend(boneIndex("root"), boneIndex("spine"), y / 0.21);
    if (y < 0.46)
      return blend(boneIndex("spine"), boneIndex("chest"), (y - 0.21) / 0.21);
    if (y < 0.6)
      return blend(boneIndex("chest"), boneIndex("neck"), (y - 0.5) / 0.09);
    return blend(boneIndex("neck"), boneIndex("head"), (y - 0.6) / 0.06);
  };
  // The dress and body share their torso weights to prevent animation sliding.
  skinned(
    loft(bodyRings, 72, 64),
    materials.skin,
    "UpperBodySkin",
    bodyInfluence,
  );
  const dress = surface(64, 80, (u, v) => {
    const a = u * Math.PI * 2;
    const neckline = 0.455 + 0.033 * Math.abs(Math.sin(a)) ** 2;
    const y = neckline * v;
    const [, w, f, b] = profile(bodyRings, y);
    const c = Math.cos(a);
    // Tiny tailoring channels keep the black fabric from looking like rubber.
    const seam = 0.00065 * Math.cos(a * 12) * Math.sin(v * Math.PI);
    return [
      (w + 0.002 + seam) * Math.sin(a),
      y,
      (c > 0 ? f + 0.002 : b + 0.002) * c,
    ];
  });
  skinned(dress, materials.dress, "BlackBateauDress", bodyInfluence);
  const necklinePoints: Point[] = Array.from({ length: 97 }, (_, i) => {
    const a = (i / 96) * Math.PI * 2,
      y = 0.455 + 0.033 * Math.sin(a) ** 2;
    const [, w, f, b] = profile(bodyRings, y);
    return [
      (w + 0.0025) * Math.sin(a),
      y,
      (Math.cos(a) > 0 ? f + 0.0028 : b + 0.0028) * Math.cos(a),
    ];
  });
  skinned(
    sweep(
      necklinePoints,
      () => 0.0017,
      () => 0.0014,
      120,
      6,
    ),
    materials.piping,
    "NecklineBinding",
    bodyInfluence,
  );
  // Close the waist cut; no hidden lower body or legs are generated.
  const base = surface(1, 64, (u, v) => [
    Math.sin(u * Math.PI * 2) * 0.143 * v,
    0.0001,
    Math.cos(u * Math.PI * 2) * 0.092 * v,
  ]);
  skinned(base, materials.dress, "WaistCut", bodyInfluence);

  for (const side of ["left", "right"] as const) {
    const sign = side === "left" ? 1 : -1;
    const upper = boneIndex(`${side}UpperArm`),
      forearm = boneIndex(`${side}Forearm`),
      hand = boneIndex(`${side}Hand`);
    const armInfluence = (_x: number, y: number): Influence =>
      y > 0.11
        ? blend(upper, forearm, (0.269 - y) / 0.078)
        : blend(forearm, hand, (0.03 - y) / 0.063);
    const arm = sweep(
      [
        [sign * 0.216, 0.489, 0],
        [sign * 0.239, 0.415, 0],
        [sign * 0.262, 0.285, 0],
        [sign * 0.266, 0.225, 0],
        [sign * 0.273, 0.145, 0.002],
        [sign * 0.276, -0.023, 0],
      ],
      (t) => {
        const radii = [
          0.034, 0.044, 0.039, 0.03, 0.034, 0.031, 0.024, 0.019, 0.017,
        ];
        const p = t * (radii.length - 1),
          i = Math.min(Math.floor(p), radii.length - 2);
        return radii[i] + (radii[i + 1] - radii[i]) * (p - i);
      },
      (t) => 0.035 * (1 - t) + 0.014 * t,
      64,
      24,
    );
    skinned(arm, materials.skin, `${side}ArmSkin`, armInfluence);
    const sleeve = sweep(
      [
        [sign * 0.212, 0.488, 0],
        [sign * 0.229, 0.456, 0],
        [sign * 0.242, 0.412, 0],
      ],
      (t) => 0.047 - t * 0.001,
      (t) => 0.042 - 0.003 * t,
      26,
      32,
    );
    skinned(sleeve, materials.dress, `${side}CapSleeve`, armInfluence);

    const palm = loft(
      [
        [-0.091, 0.02, 0.009, 0.008],
        [-0.077, 0.027, 0.012, 0.011],
        [-0.045, 0.03, 0.014, 0.012],
        [-0.019, 0.02, 0.013, 0.012],
        [0.002, 0.017, 0.014, 0.014],
      ],
      36,
      32,
    );
    palm.translate(sign * 0.276, 0, 0);
    skinned(palm, materials.skin, `${side}Palm`, armInfluence);
    for (const [i, finger] of FINGERS.entries()) {
      const names = JOINTS.map((j) => fingerBone(side, finger, j));
      const start = rig.bones[names[0]].getWorldPosition(new Vector3());
      const length = [0.053, 0.069, 0.077, 0.07, 0.054][i];
      const radius = [0.009, 0.0073, 0.0076, 0.0069, 0.0061][i];
      const thumb = finger === "thumb";
      const points = [0, 0.44, 0.76, 0.95, 1].map(
        (t): Point => [
          start.x - (thumb ? sign * 0.65 * length * t : 0),
          start.y - length * t,
          start.z,
        ],
      );
      const fingerGeometry = sweep(
        points,
        (t) =>
          radius *
          (1 - t * 0.22) *
          (t > 0.9
            ? Math.sqrt(Math.max(0.001, 1 - ((t - 0.9) / 0.1) ** 2))
            : 1),
        (t) =>
          radius *
          0.82 *
          (1 - t * 0.2) *
          (t > 0.9
            ? Math.sqrt(Math.max(0.001, 1 - ((t - 0.9) / 0.1) ** 2))
            : 1),
        36,
        16,
      );
      skinned(
        fingerGeometry,
        materials.skin,
        `${side}_${finger}_Skin`,
        (_x, y) => {
          const t = (start.y - y) / length;
          if (t < 0.2)
            return blend(hand, boneIndex(names[0]), (t + 0.08) / 0.22);
          if (t < 0.59)
            return blend(
              boneIndex(names[0]),
              boneIndex(names[1]),
              (t - 0.35) / 0.18,
            );
          return blend(
            boneIndex(names[1]),
            boneIndex(names[2]),
            (t - 0.67) / 0.18,
          );
        },
      );
      const nail = mesh(
        new SphereGeometry(1, 16, 12),
        materials.nails,
        `${side}_${finger}_Nail`,
      );
      nail.scale.set(radius * 0.7, length * 0.12, 0.0012);
      nail.position.set(
        thumb ? -sign * length * 0.65 * 0.13 : 0,
        -length * 0.13,
        radius * 0.77,
      );
      rig.bones[names[2]].add(nail);
    }
  }
  rig.bones.head.add(
    createFace(materials, appearance.skinColor),
    createHair(materials),
  );
  model.updateMatrixWorld(true);
  return {
    model,
    rig,
    dispose() {
      const geometries = new Set<BufferGeometry>();
      model.traverse((object) => {
        if (object instanceof Mesh) geometries.add(object.geometry);
      });
      for (const geometry of geometries) geometry.dispose();
      for (const material of Object.values(materials)) material.dispose();
      rig.skeleton.dispose();
    },
  };
}
