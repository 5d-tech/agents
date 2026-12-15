# BlackJackTable

A reusable React Three Fiber / Three.js table. The model owns its geometry and textures; it does not own a camera, lights, controls, floor, or game state. All textures are generated locally, with no image downloads. The felt adapts the emerald palette, tonal suit pattern, and fine fibers of `App.css`.

```tsx
import { Canvas } from '@react-three/fiber'
import { BlackJackTable, TABLE_DIMENSIONS } from './threejs_components/BlackJackTable'

<Canvas camera={{ position: [2, 7, 11], fov: 38 }} shadows>
  <ambientLight intensity={1.5} />
  <directionalLight position={[0, 8, 4]} intensity={3} castShadow />
  <BlackJackTable feltColor="#12563e" railColor="#211b19" trimColor="#b99a61" logo="Black Jack">
    {/* Future cards/chips belong in this local coordinate system. */}
  </BlackJackTable>
</Canvas>
```

The group accepts standard R3F group props (`position`, `rotation`, `scale`, events, etc.). `children` can contain future game objects. Local +Y is up, +Z faces the players, and -Z faces the dealer. The tabletop spans X approximately -3.4…3.4, with a straight dealer edge at Z -1.7 and a rounded front at Z 1.7. `TABLE_DIMENSIONS.surfaceY` is 2.24; place objects slightly above it (2.26 accounts for the felt bevel). The playable cloth is inset from the padded rail. Dimensions are local units and scale with the group.

`BlackJackTableScene` is the optional full-height viewer, including studio lighting, shadows, a responsive camera, bounded orbit/zoom controls, front/tabletop presets, and a WebGL fallback. It accepts `tableProps`, `className`, and an optional `onBack` callback. Rendering is on demand, so a stationary table does not run a continuous animation loop.

The opening page's cards enter this viewer. `#table` opens it directly. No dealing, betting, cards, chips, or dealer logic is included.
