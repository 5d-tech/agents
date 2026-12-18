// The half-moon table: a straight dealer's edge and a rounded players' side,
// on a fluted pedestal. Blackjack and baccarat are both this table with
// their own cloth, colours and badge. It owns geometry and textures only:
// no camera, lights, floor, or game state.

import type { ThreeElements } from "@react-three/fiber";
import { type ReactNode, useEffect, useMemo } from "react";
import { curvedBadge, railStitching, slab, TABLE_DIMENSIONS } from "./geometry";
import {
  type ClothTint,
  createFeltTexture,
  createGrainTexture,
  createLogoTexture,
  type FeltPrint,
} from "./textures";

export type HalfMoonTableProps = Omit<
  ThreeElements["group"],
  "children" | "dispose"
> & {
  feltColor?: string;
  railColor?: string;
  trimColor?: string;
  logo?: string;
  /** The table's printing on the cloth (its name, betting areas). */
  print?: FeltPrint;
  /** The cloth's tonal colours (neutral by default). */
  tint?: ClothTint;
  /** Wood and metal of the pedestal (dark green-black by default). */
  pedestalColor?: string;
  /** Future cards/chips can be composed in this group's local coordinate system. */
  children?: ReactNode;
};

/** Reusable model only. Mount inside any React Three Fiber Canvas. */
/** Where the pedestal's 53 vertical flutes sit around its half-ellipse. */
const FLUTE_ANGLES = Array.from(
  { length: 53 },
  (_, index) => ((index + 1) / 54) * Math.PI,
);

export default function HalfMoonTable({
  feltColor = "#12563e",
  railColor = "#211b19",
  trimColor = "#b99a61",
  logo = "Black Jack",
  print,
  tint,
  pedestalColor = "#25312b",
  children,
  ...groupProps
}: HalfMoonTableProps) {
  const geometries = useMemo(
    () => ({
      apron: slab(3.4, 3.4, -1.7, 0.2, 0.045),
      trim: slab(3.42, 3.42, -1.71, 0.025, 0.014),
      felt: slab(3.13, 2.86, -1.43, 0.05, 0.015),
      rail: slab(3.38, 3.38, -1.69, 0.12, 0.085, 0.29),
      piping: slab(3.425, 3.425, -1.71, 0.012, 0.012, 0.019),
      innerTrim: slab(3.075, 2.77, -1.385, 0.012, 0.008, 0.015),
      pedestal: slab(1.95, 2, -1.25, 1.57, 0.06),
      foot: slab(2.07, 2.13, -1.32, 0.13, 0.045),
      footTrim: slab(2.04, 2.1, -1.3, 0.028, 0.015),
      collar: slab(1.98, 2.03, -1.265, 0.035, 0.02),
      badge: curvedBadge(),
      stitching: railStitching(),
    }),
    [],
  );
  const grain = useMemo(() => createGrainTexture(), []);
  const felt = useMemo(
    () => createFeltTexture(feltColor, print, tint),
    [feltColor, print, tint],
  );
  const badge = useMemo(() => createLogoTexture(logo), [logo]);

  useEffect(
    () => () => {
      for (const geometry of Object.values(geometries)) geometry.dispose();
    },
    [geometries],
  );
  useEffect(() => () => grain.dispose(), [grain]);
  useEffect(() => () => felt.dispose(), [felt]);
  useEffect(() => () => badge.dispose(), [badge]);

  return (
    <group {...groupProps}>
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
      <mesh geometry={geometries.footTrim} position-y={0.245} castShadow>
        <meshStandardMaterial
          color={trimColor}
          metalness={0.78}
          roughness={0.3}
        />
      </mesh>
      <mesh
        geometry={geometries.pedestal}
        position-y={0.34}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          color={pedestalColor}
          roughness={0.48}
          metalness={0.22}
          bumpMap={grain}
          bumpScale={0.008}
        />
      </mesh>
      {/* Vertical fluting follows the same half-ellipse as the pedestal. */}
      {FLUTE_ANGLES.map((angle) => {
        return (
          <mesh
            key={angle}
            position={[
              2.014 * Math.cos(angle),
              1.125,
              -1.25 + 2.064 * Math.sin(angle),
            ]}
            castShadow
          >
            <cylinderGeometry args={[0.009, 0.009, 1.42, 5]} />
            <meshStandardMaterial
              color="#111c18"
              roughness={0.48}
              metalness={0.2}
            />
          </mesh>
        );
      })}
      <mesh geometry={geometries.badge} renderOrder={1}>
        <meshStandardMaterial
          map={badge}
          transparent
          depthWrite={false}
          metalness={0.48}
          roughness={0.35}
          polygonOffset
          polygonOffsetFactor={-2}
        />
      </mesh>
      <mesh geometry={geometries.collar} position-y={1.95} castShadow>
        <meshStandardMaterial
          color={trimColor}
          metalness={0.7}
          roughness={0.32}
        />
      </mesh>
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
        position-y={TABLE_DIMENSIONS.surfaceY - 0.05}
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
        position-y={2.23}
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
      <mesh geometry={geometries.piping} position-y={2.255}>
        <meshStandardMaterial color="#65523a" roughness={0.7} />
      </mesh>
      <lineSegments geometry={geometries.stitching}>
        <lineBasicMaterial color="#8f7b60" transparent opacity={0.48} />
      </lineSegments>
      {children}
    </group>
  );
}
