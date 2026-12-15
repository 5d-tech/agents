// The poker table: an oval with a padded leather rail all the way round, a
// brass trim, the blue cloth (felt.ts), two pedestals, and chairs at the
// far and side seats (the near two would block the camera). A variation
// of the half-moon tables built from the same kit (slabs, cloth, grain).
// It is a model, not a game: no camera, lights or state.

import type { ThreeElements } from "@react-three/fiber";
import { type ReactNode, useEffect, useMemo } from "react";
import { ovalSlab } from "../tableKit/geometry";
import { createFeltTexture, createGrainTexture } from "../tableKit/textures";
import { BLUE_TINT, printPokerFelt } from "./felt";
import { POKER_TABLE, SEAT_ANGLES } from "./layout";

export type PokerTableProps = Omit<
  ThreeElements["group"],
  "children" | "dispose"
> & {
  feltColor?: string;
  railColor?: string;
  trimColor?: string;
  children?: ReactNode;
};

const { rx, rz, railWidth, surfaceY } = POKER_TABLE;

/** A plain upholstered chair facing the table centre. */
function Chair(props: { angle: number; color: string }) {
  const a = (props.angle * Math.PI) / 180;
  const x = Math.cos(a) * (rx + 1.05);
  const z = Math.sin(a) * (rz + 1.0);
  const facing = Math.atan2(-x, -z);
  return (
    <group position={[x, 0, z]} rotation-y={facing}>
      <mesh position-y={1.32} castShadow receiveShadow>
        <boxGeometry args={[1.1, 0.18, 1.0]} />
        <meshStandardMaterial color={props.color} roughness={0.7} />
      </mesh>
      <mesh position={[0, 2.05, -0.46]} castShadow>
        <boxGeometry args={[1.1, 1.35, 0.14]} />
        <meshStandardMaterial color={props.color} roughness={0.7} />
      </mesh>
      <mesh position-y={0.62}>
        <cylinderGeometry args={[0.07, 0.1, 1.24, 10]} />
        <meshStandardMaterial color="#2a2523" metalness={0.5} roughness={0.4} />
      </mesh>
      <mesh position-y={0.04}>
        <cylinderGeometry args={[0.45, 0.5, 0.08, 20]} />
        <meshStandardMaterial color="#2a2523" metalness={0.5} roughness={0.4} />
      </mesh>
    </group>
  );
}

export default function PokerTable({
  feltColor = "#17496a",
  railColor = "#1d1714",
  trimColor = "#b99a61",
  children,
  ...groupProps
}: PokerTableProps) {
  const geometries = useMemo(
    () => ({
      apron: ovalSlab(rx + railWidth, rz + railWidth, 0.2, 0.045),
      trim: ovalSlab(
        rx + railWidth + 0.02,
        rz + railWidth + 0.02,
        0.025,
        0.014,
      ),
      felt: ovalSlab(rx, rz, 0.05, 0.015),
      rail: ovalSlab(
        rx + railWidth,
        rz + railWidth,
        0.16,
        0.11,
        railWidth + 0.02,
      ),
      innerTrim: ovalSlab(rx - 0.02, rz - 0.02, 0.012, 0.008, 0.015),
      pedestal: ovalSlab(0.75, 0.6, 1.57, 0.06),
      foot: ovalSlab(1.1, 0.9, 0.13, 0.045),
    }),
    [],
  );
  const grain = useMemo(() => createGrainTexture(), []);
  const felt = useMemo(
    () => createFeltTexture(feltColor, printPokerFelt, BLUE_TINT),
    [feltColor],
  );
  useEffect(
    () => () => {
      for (const geometry of Object.values(geometries)) geometry.dispose();
    },
    [geometries],
  );
  useEffect(() => () => grain.dispose(), [grain]);
  useEffect(() => () => felt.dispose(), [felt]);

  return (
    <group {...groupProps}>
      {[-1.9, 1.9].map((x) => (
        <group key={x} position-x={x}>
          <mesh
            geometry={geometries.foot}
            position-y={0.09}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial
              color="#171c1b"
              roughness={0.4}
              metalness={0.35}
            />
          </mesh>
          <mesh
            geometry={geometries.pedestal}
            position-y={0.34}
            castShadow
            receiveShadow
          >
            <meshStandardMaterial
              color="#1f2a33"
              roughness={0.48}
              metalness={0.22}
              bumpMap={grain}
              bumpScale={0.008}
            />
          </mesh>
        </group>
      ))}
      <mesh
        geometry={geometries.apron}
        position-y={1.99}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          color="#30221b"
          roughness={0.4}
          metalness={0.15}
        />
      </mesh>
      <mesh geometry={geometries.trim} position-y={2.035} castShadow>
        <meshStandardMaterial
          color={trimColor}
          metalness={0.76}
          roughness={0.3}
        />
      </mesh>
      <mesh
        geometry={geometries.felt}
        position-y={surfaceY - 0.05}
        receiveShadow
      >
        <meshStandardMaterial
          map={felt}
          bumpMap={grain}
          bumpScale={0.012}
          roughness={0.98}
        />
      </mesh>
      <mesh geometry={geometries.innerTrim} position-y={2.267}>
        <meshStandardMaterial
          color={trimColor}
          metalness={0.65}
          roughness={0.42}
        />
      </mesh>
      <mesh
        geometry={geometries.rail}
        position-y={2.22}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          color={railColor}
          bumpMap={grain}
          bumpScale={0.028}
          roughness={0.63}
          metalness={0.03}
        />
      </mesh>
      {SEAT_ANGLES.filter((angle) => angle === 0 || angle >= 180).map(
        (angle) => (
          <Chair key={angle} angle={angle} color="#3a2a26" />
        ),
      )}
      {children}
    </group>
  );
}
