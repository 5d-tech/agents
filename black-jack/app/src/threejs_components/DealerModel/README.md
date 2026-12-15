# DealerModel

A self-contained, stylized upper-body blackjack dealer inspired by Monica Bellucci's dark hair, almond eyes and classic Italian screen presence. This is an original procedural character, not a photorealistic likeness or scan. She wears a modest black bateau-neck dress with cap sleeves, loose waved hair, small gold-and-pearl earrings and understated makeup. The mesh ends at the waist; there are no legs.

## Preview

Run `npm run dev` from `app/`, then open `/#dealer`. The separate studio provides upper-body, portrait and three-quarter cameras, orbit/zoom, three static poses and a skeleton overlay. `/#table` and the lobby retain their existing behavior. No dealer has been positioned in the game scene.

## Use in a scene

```tsx
import { DealerModel } from './threejs_components/DealerModel'

// Inside an existing React Three Fiber Canvas:
<DealerModel position={[0, 0, 0]} pose="ready" />
```

The component creates no camera, lights, Canvas, controls or animation loop. Materials need scene lighting. Each instance owns its geometry, skeleton and materials and disposes those resources on unmount. Import `DealerModel.tsx` directly if you do not need the optional preview export.

- Coordinates: +Y up, +Z facing the player; origin at the waist cut. Approximate authored height: 0.94 units. Units are metres; set `scale` to suit the table.
- Anatomical left is +X (the viewer's right when looking at her face).
- `pose`: `ready` (default), `neutral`, `bind`, or a partial map of bone names to local Euler XYZ rotations in radians. Applying a pose resets omitted bones to their bind rotations. Presets include lightly relaxed fingers.
- Appearance props: `skinColor`, `hairColor`, `dressColor`. Color changes rebuild the owned model.
- Standard group props (`position`, `rotation`, `scale`, `visible`, etc.) and children are supported.

## Rig and keyframes

The 43-bone skeleton contains root, spine, chest, neck, head; left/right clavicle, upper arm, forearm and hand; and three bones for each of the ten fingers. Torso, dress, arms, palms and fingers are skinned with normalized weights. Facial features, earrings and hair follow the head. Hair is a rigid sculpt attached to the head, without secondary-motion bones. There are no facial blend shapes, IK solvers or finished animation clips in this version.

Get the typed handle via a React ref or `onReady`. It exposes `model`, `bones`, `skeleton`, `sockets` and `setPose`.

```tsx
import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { AnimationClip, AnimationMixer, Euler, Quaternion, QuaternionKeyframeTrack } from 'three'
import { DealerModel, dealerQuaternionTrack, type DealerModelHandle } from './threejs_components/DealerModel'

function AnimatedDealer() {
  const mixer = useRef<AnimationMixer | null>(null)

  function setup(dealer: DealerModelHandle) {
    const from = dealer.bones.rightForearm.quaternion.clone()
    const to = new Quaternion().setFromEuler(new Euler(-1.5, .12, .08))
    const track = new QuaternionKeyframeTrack(
      dealerQuaternionTrack('rightForearm'),
      [0, .6, 1.2],
      [...from.toArray(), ...to.toArray(), ...from.toArray()],
    )
    mixer.current = new AnimationMixer(dealer.model)
    mixer.current.clipAction(new AnimationClip('Reach', 1.2, [track])).play()
  }

  useFrame((_, delta) => mixer.current?.update(delta))
  return <DealerModel onReady={setup} />
}
```

For production animations, keep `onReady` stable and stop/uncache your mixer on unmount. Animate quaternions with Three.js `AnimationMixer`, or rotate the named bones directly with a timeline. The model does not overwrite rotations every frame. Changing `pose` explicitly reapplies a complete pose. With a demand-rendered Canvas, call R3F `invalidate()` after imperative edits or while playing clips.

Bone names: `root`, `spine`, `chest`, `neck`, `head`; `leftClavicle`, `leftUpperArm`, `leftForearm`, `leftHand` (and `right…`); `left_index_1`, `left_index_2`, `left_index_3`, etc. Finger names are `thumb`, `index`, `middle`, `ring`, `pinky`.

## Cards

Use `leftHandAttachment` / `rightHandAttachment` to portal React content into the hand sockets, or use `handle.sockets.left/right.add(object)` for imperative Three.js objects. Exported names are `leftCardSocket` and `rightCardSocket`. The sockets are about 6 cm down the palm and 1.9 cm toward its underside; local X runs across the hand, -Y runs toward the fingertips, +Z points out of the back of the hand. Adjust the attached card's local rotation and offset for the particular grip. Card meshes and dealing behavior are intentionally left to the gameplay integration.

## Editable GLB

`assets/dealer.glb` is a self-contained **bind-pose** export with the same named skeleton, skin weights, PBR materials and card sockets. Import into Blender or another glTF-capable editor to keyframe or refine the character. It has no animation clips. The component generates its geometry locally and does not download or load this snapshot at runtime. If editing the GLB externally, use a GLTFLoader-based component to display those edits; they do not automatically change the procedural source.

## Verification and regeneration

From `app/`:

```sh
node src/threejs_components/DealerModel/verify.mjs
node src/threejs_components/DealerModel/verify.mjs --export
npm run build
npm run lint
```

The verifier checks finite geometry, normalized and valid skin influences, bind-pose stability, finger deformation, card-socket motion, isolation between instances, pose reset, and named QuaternionKeyframeTrack playback. Export additionally reloads the GLB to verify its skeleton and sockets. Vite compiles the test model into `node_modules/.tmp/dealer-check` without changing the app build.

Current model: 43 bones, 20 skinned meshes, 118 meshes total, about 147k triangles, no image textures or external assets. The GLB is about 4.2 MB. The optional studio renders on demand. For a scene with many characters or a strict mobile budget, add LODs or bake/merge hair details before shipping.

## Files

- `DealerModel.tsx`: reusable component, ref and attachment API.
- `rig.ts`: bone layout, static poses, types and keyframe path helper.
- `geometry.ts`: surface construction, facial sculpt and skin weights.
- `appearance.ts`: materials, facial details, earrings and hair.
- `buildDealer.ts`: body, dress, limbs and mesh/skeleton assembly.
- `DealerModelScene.tsx` / `.module.css`: standalone inspection studio.
- `verify.mjs`: checks and optional GLB regeneration.
