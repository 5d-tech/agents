// The 3D stage for a table beside blackjack: the shared studio, a fixed
// camera at the player's seat framed for any aspect ratio, Delphine behind
// the table, and the projection of the table's named spots to the screen.

import { Canvas, useThree } from "@react-three/fiber";
import { type ReactNode, useEffect } from "react";
import {
  ACESFilmicToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Vector3,
} from "three";
import Dealer3D from "../delphine/Dealer3D";
import { Pacer, StageBoundary, Studio, Unavailable } from "./Studio";
import type { Point, SpotStore } from "./spots";

/** Where the camera sits for a canvas of this aspect ratio. */
export interface SeatView {
  position: [number, number, number];
  lookAt: [number, number, number];
  fov: number;
}

export type Framing = (aspect: number) => SeatView;

/** Where Delphine stands, and her scale from metres to table units. */
export interface DealerPlacement {
  position: [number, number, number];
  scale: number;
}
type Vec3 = readonly [number, number, number];

function SeatCamera(props: {
  framing: Framing;
  spots: ReadonlyMap<string, Vec3>;
  store: SpotStore;
}) {
  const { camera, size } = useThree();
  const { framing, spots, store } = props;
  useEffect(() => {
    if (!(camera instanceof PerspectiveCamera)) return;
    const seat = framing(size.width / Math.max(1, size.height));
    camera.fov = seat.fov;
    camera.position.set(...seat.position);
    camera.lookAt(...seat.lookAt);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    const project = (p: Vec3): Point => {
      const v = new Vector3(p[0], p[1], p[2]).project(camera);
      const w = new Vector3(p[0] + 1, p[1], p[2]).project(camera);
      const x = ((v.x + 1) / 2) * size.width;
      const y = ((1 - v.y) / 2) * size.height;
      const x2 = ((w.x + 1) / 2) * size.width;
      const y2 = ((1 - w.y) / 2) * size.height;
      return { x, y, unit: Math.hypot(x2 - x, y2 - y) };
    };
    const points = new Map<string, Point>();
    for (const [name, p] of spots) points.set(name, project(p));
    store.publish({
      ready: true,
      width: size.width,
      height: size.height,
      points,
    });
  }, [camera, size.width, size.height, framing, spots, store]);
  return null;
}

export default function TableStage(props: {
  framing: Framing;
  spots: ReadonlyMap<string, Vec3>;
  store: SpotStore;
  dealer: DealerPlacement;
  children: ReactNode;
}) {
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
          <SeatCamera
            framing={props.framing}
            spots={props.spots}
            store={props.store}
          />
          <Pacer />
          {props.children}
          <Dealer3D
            position={props.dealer.position}
            scale={props.dealer.scale}
          />
        </Canvas>
      </StageBoundary>
    </div>
  );
}
