// The 3D stage: the draft's table with the dealer standing behind it, seen
// from the player's seat. The camera is fixed (no orbit: the player is
// sitting at a table), and the canvas publishes the screen positions of the
// table spots where the DOM cards and chips are placed (anchors.ts).

import { Canvas, useThree } from "@react-three/fiber";
import { useEffect } from "react";
import {
  ACESFilmicToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Vector3,
} from "three";
import Dealer3D from "../../delphine/Dealer3D";
import { Pacer, StageBoundary, Studio, Unavailable } from "../../stage/Studio";
import BlackJackTable from "../../threejs_components/BlackJackTable/BlackJackTable";
import {
  type Anchors,
  type Point,
  publishAnchors,
  TABLE_SPOTS,
} from "./anchors";

/** Dealer placement: behind the straight edge, scaled from metres to table units. */
const DEALER_POSITION: [number, number, number] = [0, 2.02, -2.45];
const DEALER_SCALE = 3.15;

/** Frames the table and dealer from the player's seat for any aspect ratio,
 * and publishes where the table spots land on screen. */
function SeatCamera() {
  const { camera, size } = useThree();
  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    const aspect = size.width / Math.max(1, size.height);
    // Narrow screens sit further back so the whole table fits.
    const back = aspect < 1 ? 7.9 + (1 - aspect) * 6 : aspect < 1.4 ? 7.6 : 6.9;
    camera.fov = aspect < 1 ? 50 : 42;
    camera.position.set(0, 7.0, back - 0.4);
    camera.lookAt(0, 2.85, -0.75);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const project = (p: readonly [number, number, number]): Point => {
      const v = new Vector3(p[0], p[1], p[2]).project(camera);
      const w = new Vector3(p[0] + 1, p[1], p[2]).project(camera);
      const x = ((v.x + 1) / 2) * size.width;
      const y = ((1 - v.y) / 2) * size.height;
      const x2 = ((w.x + 1) / 2) * size.width;
      const y2 = ((1 - w.y) / 2) * size.height;
      return { x, y, unit: Math.hypot(x2 - x, y2 - y) };
    };
    const next: Anchors = {
      ready: true,
      width: size.width,
      height: size.height,
      shoe: project(TABLE_SPOTS.shoe),
      discard: project(TABLE_SPOTS.discard),
      dealer: project(TABLE_SPOTS.dealer),
      tray: project(TABLE_SPOTS.tray),
      dealerHead: project(TABLE_SPOTS.dealerHead),
      spots: [1, 2, 3, 4].map((n) =>
        Array.from({ length: n }, (_, i) => project(TABLE_SPOTS.spot(i, n))),
      ),
      bets: [1, 2, 3, 4].map((n) =>
        Array.from({ length: n }, (_, i) => project(TABLE_SPOTS.bet(i, n))),
      ),
    };
    publishAnchors(next);
  }, [camera, size.width, size.height]);
  return null;
}

export default function Stage3D() {
  return (
    <div className="stage3d" aria-hidden="true">
      <StageBoundary>
        <Canvas
          shadows={{ type: PCFShadowMap }}
          dpr={[1, 1.75]}
          frameloop="demand"
          camera={{ fov: 42, near: 0.1, far: 120, position: [0, 6.1, 8.6] }}
          gl={{
            antialias: true,
            alpha: false,
            toneMapping: ACESFilmicToneMapping,
            toneMappingExposure: 1.05,
            preserveDrawingBuffer: false,
          }}
          fallback={<Unavailable />}
        >
          <color attach="background" args={["#0b1110"]} />
          <Studio />
          <SeatCamera />
          <Pacer />
          <BlackJackTable />
          <Dealer3D position={DEALER_POSITION} scale={DEALER_SCALE} />
        </Canvas>
      </StageBoundary>
    </div>
  );
}
