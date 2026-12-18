// Run from app/: node src/threejs_components/DealerModel/verify.mjs
import assert from "node:assert/strict";
import {
  AnimationClip,
  AnimationMixer,
  Euler,
  Quaternion,
  QuaternionKeyframeTrack,
  Vector3,
} from "three";
import { build } from "vite";

await build({
  configFile: false,
  logLevel: "error",
  build: {
    ssr: "src/threejs_components/DealerModel/buildDealer.ts",
    outDir: "node_modules/.tmp/dealer-check",
    emptyOutDir: true,
    minify: false,
  },
});
const { buildDealer } = await import(
  "../../../node_modules/.tmp/dealer-check/buildDealer.js"
);
const dealer = buildDealer(),
  other = buildDealer();
const { model, rig } = dealer;
assert.equal(rig.skeleton.bones.length, 43);
assert.equal(new Set(rig.skeleton.bones.map((bone) => bone.name)).size, 43);
let vertices = 0,
  triangles = 0,
  meshes = 0,
  skinned = 0;
model.updateMatrixWorld(true);
model.traverse((object) => {
  if (!object.isMesh) return;
  meshes++;
  const geometry = object.geometry,
    positions = geometry.getAttribute("position");
  vertices += positions.count;
  triangles += geometry.index ? geometry.index.count / 3 : positions.count / 3;
  for (const value of positions.array)
    assert.ok(
      Number.isFinite(value),
      `${object.name} contains nonfinite positions`,
    );
  if (!object.isSkinnedMesh) return;
  skinned++;
  const weights = geometry.getAttribute("skinWeight"),
    indices = geometry.getAttribute("skinIndex");
  for (let i = 0; i < positions.count; i++) {
    let sum = 0;
    for (let j = 0; j < 4; j++) {
      sum += weights.array[i * 4 + j];
      assert.ok(indices.array[i * 4 + j] < rig.skeleton.bones.length);
    }
    assert.ok(
      Math.abs(sum - 1) < 1e-6,
      `${object.name}: weights do not sum to one`,
    );
  }
  // No mesh may jump away from its authoring coordinates in the bind pose.
  for (let i = 0; i < positions.count; i += 113) {
    const vertex = new Vector3().fromBufferAttribute(positions, i);
    assert.ok(
      vertex.distanceTo(object.applyBoneTransform(i, vertex.clone())) < 1e-6,
    );
  }
});
const socketStart = rig.sockets.left.getWorldPosition(new Vector3());
rig.setPose({
  leftForearm: [-1.3, 0, 0],
  left_index_1: [0.4, 0, 0],
  left_index_2: [0.5, 0, 0],
});
model.updateMatrixWorld(true);
assert.ok(
  rig.sockets.left.getWorldPosition(new Vector3()).distanceTo(socketStart) >
    0.2,
);
assert.equal(
  other.rig.bones.leftForearm.rotation.x,
  0,
  "instances must not share bones",
);
const finger = model.getObjectByName("left_index_Skin");
const tipIndex = finger.geometry.attributes.position.count - 1;
const tip = new Vector3().fromBufferAttribute(
  finger.geometry.attributes.position,
  tipIndex,
);
const curled = finger.applyBoneTransform(tipIndex, tip.clone());
rig.setPose({ leftForearm: [-1.3, 0, 0] });
model.updateMatrixWorld(true);
assert.ok(
  curled.distanceTo(finger.applyBoneTransform(tipIndex, tip.clone())) > 0.018,
  "finger chain must deform fingertip",
);

rig.setPose({});
const mixer = new AnimationMixer(model);
const q = new Quaternion().setFromEuler(new Euler(-1.2, 0, 0));
const clip = new AnimationClip("ElbowCheck", 1, [
  new QuaternionKeyframeTrack(
    "leftForearm.quaternion",
    [0, 1],
    [0, 0, 0, 1, ...q.toArray()],
  ),
]);
mixer.clipAction(clip).play();
mixer.update(0.5);
assert.ok(
  Math.abs(rig.bones.leftForearm.rotation.x + 0.6) < 1e-5,
  "named animation tracks must resolve",
);
mixer.stopAllAction();
mixer.uncacheRoot(model);
rig.setPose({});
assert.equal(
  rig.bones.left_index_2.rotation.x,
  0,
  "reset must clear finger rotations",
);
assert.equal(rig.bones.leftForearm.rotation.x, 0);

if (process.argv.includes("--export")) {
  const { GLTFExporter } = await import(
    "three/addons/exporters/GLTFExporter.js"
  );
  const { mkdir, writeFile } = await import("node:fs/promises");
  // GLTFExporter uses the browser FileReader API even for an image-free binary.
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((result) => {
        this.result = result;
        this.onloadend?.();
      });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((result) => {
        this.result = `data:${blob.type};base64,${Buffer.from(result).toString("base64")}`;
        this.onloadend?.();
      });
    }
  };
  model.updateMatrixWorld(true);
  const binary = await new GLTFExporter().parseAsync(model, {
    binary: true,
    onlyVisible: true,
  });
  const bytes = Buffer.from(binary);
  assert.equal(bytes.toString("utf8", 0, 4), "glTF");
  const jsonLength = bytes.readUInt32LE(12);
  const gltf = JSON.parse(bytes.toString("utf8", 20, 20 + jsonLength));
  assert.ok(gltf.skins.length > 0);
  assert.equal(gltf.skins[0].joints.length, 43);
  assert.ok(gltf.nodes.some((node) => node.name === "leftCardSocket"));
  const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js");
  const loaded = await new GLTFLoader().parseAsync(binary, "");
  assert.ok(loaded.scene.getObjectByName("leftCardSocket"));
  assert.equal(
    loaded.scene.getObjectByName("leftArmSkin").skeleton.bones.length,
    43,
  );
  const output = new URL("./assets/dealer.glb", import.meta.url);
  await mkdir(new URL("./assets/", import.meta.url), { recursive: true });
  await writeFile(output, bytes);
  console.log(
    `Exported rigged bind-pose GLB: ${(bytes.length / 1024 / 1024).toFixed(2)} MB`,
  );
}
dealer.dispose();
other.dispose();
console.log(
  `Dealer checks passed: 43 bones, ${skinned} skinned meshes, ${meshes} meshes, ${vertices.toLocaleString()} vertices, ${triangles.toLocaleString()} triangles. Skin weights, bind pose, finger deformation, independent instances, card sockets and AnimationMixer verified.`,
);
