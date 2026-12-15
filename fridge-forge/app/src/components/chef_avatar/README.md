# ChefAvatar: Big Mama

An animated cut-out ("paper doll") chef, built in Rive and driven through a
view model. `ChefAvatar` is a controlled component: it maps props onto the
view model and nothing else. Movement lives in `../kitchen/useChefDirector.ts`.

```tsx
<ChefAvatar
  ref={handle}               // handle.wave()
  isWalking={false}
  isTalking={true}
  activity="chop"            // 'none' | 'chop' | 'stir' | 'present'
  facing="left"              // authored facing right; left = CSS mirror
  onReady={() => {}}
  onOneShotDone={() => {}}   // wave finished / present reached its hold
/>
```

She fills her (square) box with her feet at the bottom-centre. Give her a
square box whose bottom edge is the floor, and she stands on it.

## Testing it: the playground

`pnpm dev`, then open **/playground.html**. It is a separate page from the
main app (`index.html` / `App.tsx`), so the main app can change freely.

- **Kitchen** tab: the full scene with the director, ambient mode, scripts and
  recipe steps (`#kitchen`, add `?debug` for the floor overlay).
- **Avatar** tab: `ChefAvatar` alone with every prop as a control, backdrops,
  a size slider, a floor line and an event log (`#avatar`).

Source: `src/playground/`. Built alongside the app by `pnpm build`
(`dist/playground.html`).

## Files

| File | What |
| --- | --- |
| `ChefAvatar.tsx` | the component (`useRive` and `<RiveComponent/>` together, never remounted) |
| `types.ts` | props, handle and activity types |
| `rig.generated.ts` | rig constants written by the Rive project's generator (stride, height, durations) |
| `chef.riv` | the built Rive file |

## Runtime contract

**Artboard** `Chef` (1024×1024, origin top-left; the rig's `root` sits at
(512, 1024), the point between her feet).

**View model `ChefVM`** (data binding, no state machine inputs):

| Property | Type | Meaning |
| --- | --- | --- |
| `isWalking` | boolean | walk cycle; always wins over any activity |
| `isTalking` | boolean | talk loop on the face layer, on top of any body state |
| `activity` | enum `ChefActivity`: `none`, `chop`, `stir`, `present` | looping or held body activity |
| `wave` | trigger | one-shot wave from idle, chop or stir; resumes the activity after |
| `oneShotDone` | trigger | fired *by the state machine* at the end of `wave` and when `present` reaches its hold |

**State machine `ChefStateMachine`**, three layers with disjoint properties:

| Layer | States | Owns |
| --- | --- | --- |
| Body | Idle, Walk, Chop, Stir, PresentLift → PresentHold, Wave | every body, limb, toque, hair-curl and prop transform/opacity |
| Blink | Blink (always) | `lid_near`, `lid_far` scaleY |
| Talk | FaceRest ↔ Talk (`isTalking`) | `mouth_smile/open/wide` opacity, `brow_near/far`, `head_talk` rotation |

No property is keyed by two layers. The generator checks this and refuses to
build if it happens. Within a layer, every animation keys every property the
layer owns, so crossfades never leave stale values. Head nods while talking
live on `head_talk`, a node nested inside the body-owned `head`, so they add on
top of the body's head motion instead of fighting it.

Transitions: Idle ↔ Walk on `isWalking` (220/260 ms). Idle → Chop/Stir/
PresentLift on `activity` (300/300/200 ms), and back to Idle when `activity`
changes (320 ms). Any activity → Walk when `isWalking`. Idle/Chop/Stir → Wave
on the `wave` trigger, then Wave → Idle at 100 % exit time (then Idle re-enters
the current activity).

## Animations

| Animation | Layer | Type | Length | Notes |
| --- | --- | --- | --- | --- |
| `idle` | Body | loop | 3.5 s | breath, weight shift, hand on hip, toque/curl/apron settle |
| `walk` | Body | loop | 1.0 s (2 steps) | contact poses at 0 % and 50 %, hips drop at contact, waddle roll, arm swing, toque/curl/apron lag |
| `chop` | Body | loop | 1.2 s | three strikes; the far hand steadies the veg, the head follows the knife |
| `stir` | Body | loop | 1.6 s | spoon traces a circle in a held saucepan, three steam puffs |
| `present` | Body | one-shot | 1.8 s | dip, lift with overshoot, settle. Echoes the icon |
| `present_hold` | Body | loop | 2.5 s | holds the cake up and breathes |
| `wave` | Body | one-shot | 1.5 s | near hand up, three waves, nod, back to the idle pose |
| `blink` | Blink | loop | 11.2 s | four blinks at uneven gaps, one double blink |
| `talk` | Talk | loop | 2.2 s | mouth changes every 0.12–0.3 s, nods, brow lifts |
| `face_rest` | Talk | loop | 1 s | closed smile, brows at rest |

## Part names (animation API)

Pivots sit at the joints. Rest rotations are all 0 (arms hang straight down).

```
root
├─ ground_shadow
└─ hips
   ├─ leg_far_thigh › leg_far_shin › leg_far_foot
   ├─ leg_near_thigh › leg_near_shin › leg_near_foot
   └─ torso
      ├─ coat, buttons, apron_skirt (swings from the waist), apron_band, collar
      ├─ prop_board (chop), prop_pan (stir), prop_steam › steam_a/b/c
      ├─ arm_far_upper › arm_far_fore › hand_far › prop_cake
      ├─ head › head_talk
      │   ├─ hair_back, hair_curl (swings), hair_side_right, toque (lags)
      │   ├─ ear, face, eye_far/eye_near (› lid_far/lid_near), brow_far/brow_near
      │   ├─ nose, mouth › mouth_smile / mouth_open / mouth_wide
      │   └─ hair_front (bangs)
      └─ arm_near_upper › arm_near_fore › hand_near › prop_knife, prop_spoon
```

Props are always in the tree and shown with opacity only during their
activity.

## Walking without foot sliding

The legs are a pendulum about the hip. During a stance the planted foot moves
backwards relative to the hips by `2 · L · sin θ` per step (`L` = hip-to-ankle
length = 124.2 artboard px, `θ` = 0.45 rad thigh swing). One cycle is two steps:

```
WALK_STRIDE_ARTBOARD_PX = 4 · L · sin θ ≈ 216 artboard px per 1.0 s
```

The director converts that to image px at her current depth (see
`../kitchen/stations.ts: walkSpeed`). The hips drop by `L · (1 − cos θ)` at
each contact, so the planted foot stays on the floor through the stance. The
thigh angle is linear in time, so foot speed varies by ±10 % (cos 0.45 ≈ 0.9)
across a stance. That is invisible at this size.

## Rebuilding `chef.riv`

`chef.riv` and `rig.generated.ts` are built from a Rive project that is not
in this repository. Change them together: the component reads the rig's
constants from `rig.generated.ts`.
